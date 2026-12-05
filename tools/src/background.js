// Service worker：解析 mp4 地址(syndication)、驱动 offscreen 转换、调用 chrome.downloads 保存。
import { loadSettings } from './shared.js';

const jobs = new Map(); // jobId -> {port, resolve, reject, onProgress}
const downloads = new Map(); // downloadId -> jobId
let busy = false;
let creatingOffscreen = null;

// ---------- offscreen ----------
async function hasOffscreen() {
  if (chrome.runtime.getContexts) {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    return ctx.length > 0;
  }
  return false;
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS'],
        justification: '在本地解码 MP4 并编码为 GIF，生成 blob 供下载',
      })
      .catch((e) => {
        if (!/single offscreen|already exists/i.test(String(e?.message))) throw e;
      })
      .finally(() => (creatingOffscreen = null));
  }
  await creatingOffscreen;
}

const toOffscreen = (msg) => chrome.runtime.sendMessage({ target: 'offscreen', ...msg });

// ---------- 解析 mp4 地址 ----------
export function syndicationToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(6 ** 2).replace(/(0+|\.)/g, '');
}

function widthOfUrl(u) {
  const m = u.match(/\/(\d{2,4})x(\d{2,4})\//);
  return m ? Number(m[1]) : 0;
}

// 选择用于转 GIF 的 mp4：宽度 >= 目标宽度中码率最低的；都不够宽则取最高码率。
export function pickVariant(variants, targetWidth) {
  const mp4 = variants.filter((v) => /mp4/i.test(v.content_type || v.type || '') && (v.url || v.src));
  if (!mp4.length) return null;
  const norm = mp4.map((v) => ({ url: v.url || v.src, bitrate: v.bitrate || 0, width: widthOfUrl(v.url || v.src) }));
  const enough = norm.filter((v) => v.width >= targetWidth);
  if (enough.length) return enough.sort((a, b) => a.bitrate - b.bitrate)[0].url;
  return norm.sort((a, b) => b.bitrate - a.bitrate)[0].url;
}

export function collectVideoMedia(data) {
  const lists = [data.mediaDetails, data.quoted_tweet?.mediaDetails, data.parent?.mediaDetails];
  const out = [];
  for (const l of lists) {
    for (const m of l || []) {
      if (m.type === 'video' || m.type === 'animated_gif') out.push(m);
    }
  }
  if (!out.length && data.video?.variants) out.push({ video_info: { variants: data.video.variants } });
  return out;
}

async function lookupMp4(tweetId, videoIndex, targetWidth) {
  if (!/^\d+$/.test(String(tweetId || ''))) {
    throw new JobError('NO_TWEET', '无法识别这条推文的 ID，不能获取视频地址');
  }
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${syndicationToken(tweetId)}`;
  let resp;
  try {
    resp = await fetch(url, { credentials: 'omit' });
  } catch {
    throw new JobError('LOOKUP_FAILED', '网络错误，无法查询视频地址');
  }
  if (resp.status === 404) throw new JobError('LOOKUP_FAILED', '推文不存在或受限(敏感/受保护)，无法获取视频地址');
  if (!resp.ok) throw new JobError('LOOKUP_FAILED', `查询视频地址失败（HTTP ${resp.status}）`);
  let data;
  try {
    data = await resp.json();
  } catch {
    throw new JobError('LOOKUP_FAILED', '推文数据解析失败，可能该推文受限或需要登录');
  }
  const media = collectVideoMedia(data);
  if (!media.length) throw new JobError('NO_VIDEO', '未能在推文数据中找到视频（可能是受限内容或需要登录）');
  const m = media[Math.min(Math.max(0, videoIndex || 0), media.length - 1)];
  const picked = pickVariant(m.video_info?.variants || [], targetWidth);
  if (!picked) throw new JobError('NO_VIDEO', '该视频没有可用的 MP4 版本（可能仅提供 HLS）');
  return picked;
}

class JobError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

// ---------- 任务 ----------
function filenameFor(req) {
  const base = req.tweetId || req.mediaId || 'media';
  return `x-${base}-${req.n || 1}.gif`;
}

async function download(url, filename) {
  const id = await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  if (id === undefined) throw new Error(chrome.runtime.lastError?.message || '下载未启动');
  return id;
}

async function runJob(req, job, say) {
  const filename = filenameFor(req);
  // 真 GIF：原样下载
  if (req.kind === 'gif-img') {
    if (!/^https:\/\/pbs\.twimg\.com\//.test(req.url || '')) throw new JobError('BAD_URL', '不支持的图片地址');
    say({ type: 'progress', stage: 'save', pct: 100 });
    const id = await download(req.url, filename);
    return { filename, downloadId: id };
  }

  const settings = await loadSettings();
  say({ type: 'progress', stage: 'lookup', pct: 0 });
  const mp4 = req.url && /^https:\/\/video\.twimg\.com\//.test(req.url) && /\.mp4(\?|$)/.test(req.url)
    ? req.url
    : await lookupMp4(req.tweetId, req.videoIndex, settings.maxWidth);

  await ensureOffscreen();
  const result = await new Promise((resolve, reject) => {
    job.resolve = resolve;
    job.reject = reject;
    job.onProgress = (p) => say({ type: 'progress', stage: p.stage, pct: p.pct });
    toOffscreen({ type: 'convert', jobId: job.id, url: mp4, settings, truncate: !!req.truncate }).catch((e) =>
      reject(new JobError('OFFSCREEN', '转换进程启动失败：' + (e?.message || e))),
    );
  });

  say({ type: 'progress', stage: 'save', pct: 100 });
  try {
    const id = await download(result.url, filename);
    downloads.set(id, job.id);
    return { filename, downloadId: id, ...result };
  } catch (e) {
    // 兜底：改用 data: URL 再试；仍失败则交给页面用 <a download> 保存
    const r = await toOffscreen({ type: 'dataurl', jobId: job.id }).catch(() => null);
    if (r?.ok) {
      try {
        const id = await download(r.dataUrl, filename);
        downloads.set(id, job.id);
        return { filename, downloadId: id, ...result };
      } catch {
        return { filename, fallbackDataUrl: r.dataUrl, ...result };
      }
    }
    throw new JobError('DOWNLOAD_FAILED', '保存文件失败：' + (e?.message || e));
  }
}

async function cleanupJob(jobId, delayRelease = false) {
  if (!delayRelease) {
    await toOffscreen({ type: 'release', jobId }).catch(() => {});
  }
  if (!busy && downloads.size === 0) {
    try {
      if (await hasOffscreen()) await chrome.offscreen.closeDocument();
    } catch {}
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  const jobId = downloads.get(delta.id);
  if (!jobId) return;
  const st = delta.state?.current;
  if (st === 'complete' || st === 'interrupted') {
    downloads.delete(delta.id);
    cleanupJob(jobId);
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'xgif-job') return;
  let job = null;
  const say = (m) => {
    try {
      port.postMessage(m);
    } catch {}
  };
  port.onMessage.addListener(async (msg) => {
    if (msg.type === 'cancel') {
      if (job) toOffscreen({ type: 'cancel', jobId: job.id }).catch(() => {});
      return;
    }
    if (msg.type !== 'start') return;
    if (busy) {
      say({ type: 'error', code: 'BUSY', message: '已有转换任务进行中，请稍候再试' });
      return;
    }
    busy = true;
    job = { id: crypto.randomUUID() };
    jobs.set(job.id, job);
    try {
      const r = await runJob(msg.req, job, say);
      say({
        type: 'done',
        filename: r.filename,
        size: r.size,
        truncated: r.truncated,
        fallbackDataUrl: r.fallbackDataUrl,
      });
      busy = false;
      if (!r.downloadId) await cleanupJob(job.id);
    } catch (e) {
      busy = false;
      say({
        type: 'error',
        code: e.code || 'UNKNOWN',
        message: e.message || '未知错误',
        duration: e.duration,
        max: e.max,
      });
      await cleanupJob(job.id);
    } finally {
      jobs.delete(job.id);
    }
  });
  port.onDisconnect.addListener(() => {
    if (job && jobs.has(job.id)) toOffscreen({ type: 'cancel', jobId: job.id }).catch(() => {});
  });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== 'background') return;
  const job = jobs.get(msg.jobId);
  if (!job) return;
  if (msg.type === 'progress') job.onProgress?.(msg);
  else if (msg.type === 'done') job.resolve?.(msg);
  else if (msg.type === 'error') job.reject?.(new JobError(msg.code, msg.message, { duration: msg.duration, max: msg.max }));
});
