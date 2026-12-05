(() => {
  // src/shared.js
  var DEFAULTS = Object.freeze({
    maxWidth: 480,
    // 输出 GIF 最大宽度(px)
    fps: 15,
    // 帧率
    maxDuration: 15,
    // 最大时长(秒)
    maxSourceMB: 50
    // 源 MP4 大小上限(MB)
  });
  var LIMITS = Object.freeze({
    widths: [320, 480, 640],
    fps: [5, 20],
    maxDuration: [1, 60],
    maxSourceMB: [1, 200]
  });
  var clamp = (v, [lo, hi], fallback) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  function sanitizeSettings(raw = {}) {
    const w = Number(raw.maxWidth);
    return {
      maxWidth: LIMITS.widths.includes(w) ? w : DEFAULTS.maxWidth,
      fps: clamp(raw.fps, LIMITS.fps, DEFAULTS.fps),
      maxDuration: clamp(raw.maxDuration, LIMITS.maxDuration, DEFAULTS.maxDuration),
      maxSourceMB: clamp(raw.maxSourceMB, LIMITS.maxSourceMB, DEFAULTS.maxSourceMB)
    };
  }
  async function loadSettings() {
    try {
      const got = await chrome.storage.local.get("settings");
      return sanitizeSettings(got.settings || {});
    } catch {
      return { ...DEFAULTS };
    }
  }

  // src/background.js
  var jobs = /* @__PURE__ */ new Map();
  var downloads = /* @__PURE__ */ new Map();
  var busy = false;
  var creatingOffscreen = null;
  async function hasOffscreen() {
    if (chrome.runtime.getContexts) {
      const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
      return ctx.length > 0;
    }
    return false;
  }
  async function ensureOffscreen() {
    if (await hasOffscreen()) return;
    if (!creatingOffscreen) {
      creatingOffscreen = chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["BLOBS"],
        justification: "\u5728\u672C\u5730\u89E3\u7801 MP4 \u5E76\u7F16\u7801\u4E3A GIF\uFF0C\u751F\u6210 blob \u4F9B\u4E0B\u8F7D"
      }).catch((e) => {
        if (!/single offscreen|already exists/i.test(String(e?.message))) throw e;
      }).finally(() => creatingOffscreen = null);
    }
    await creatingOffscreen;
  }
  var toOffscreen = (msg) => chrome.runtime.sendMessage({ target: "offscreen", ...msg });
  function syndicationToken(id) {
    return (Number(id) / 1e15 * Math.PI).toString(6 ** 2).replace(/(0+|\.)/g, "");
  }
  function widthOfUrl(u) {
    const m = u.match(/\/(\d{2,4})x(\d{2,4})\//);
    return m ? Number(m[1]) : 0;
  }
  function pickVariant(variants, targetWidth) {
    const mp4 = variants.filter((v) => /mp4/i.test(v.content_type || v.type || "") && (v.url || v.src));
    if (!mp4.length) return null;
    const norm = mp4.map((v) => ({ url: v.url || v.src, bitrate: v.bitrate || 0, width: widthOfUrl(v.url || v.src) }));
    const enough = norm.filter((v) => v.width >= targetWidth);
    if (enough.length) return enough.sort((a, b) => a.bitrate - b.bitrate)[0].url;
    return norm.sort((a, b) => b.bitrate - a.bitrate)[0].url;
  }
  function collectVideoMedia(data) {
    const lists = [data.mediaDetails, data.quoted_tweet?.mediaDetails, data.parent?.mediaDetails];
    const out = [];
    for (const l of lists) {
      for (const m of l || []) {
        if (m.type === "video" || m.type === "animated_gif") out.push(m);
      }
    }
    if (!out.length && data.video?.variants) out.push({ video_info: { variants: data.video.variants } });
    return out;
  }
  async function lookupMp4(tweetId, videoIndex, targetWidth) {
    if (!/^\d+$/.test(String(tweetId || ""))) {
      throw new JobError("NO_TWEET", "\u65E0\u6CD5\u8BC6\u522B\u8FD9\u6761\u63A8\u6587\u7684 ID\uFF0C\u4E0D\u80FD\u83B7\u53D6\u89C6\u9891\u5730\u5740");
    }
    const url = `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${syndicationToken(tweetId)}`;
    let resp;
    try {
      resp = await fetch(url, { credentials: "omit" });
    } catch {
      throw new JobError("LOOKUP_FAILED", "\u7F51\u7EDC\u9519\u8BEF\uFF0C\u65E0\u6CD5\u67E5\u8BE2\u89C6\u9891\u5730\u5740");
    }
    if (resp.status === 404) throw new JobError("LOOKUP_FAILED", "\u63A8\u6587\u4E0D\u5B58\u5728\u6216\u53D7\u9650(\u654F\u611F/\u53D7\u4FDD\u62A4)\uFF0C\u65E0\u6CD5\u83B7\u53D6\u89C6\u9891\u5730\u5740");
    if (!resp.ok) throw new JobError("LOOKUP_FAILED", `\u67E5\u8BE2\u89C6\u9891\u5730\u5740\u5931\u8D25\uFF08HTTP ${resp.status}\uFF09`);
    let data;
    try {
      data = await resp.json();
    } catch {
      throw new JobError("LOOKUP_FAILED", "\u63A8\u6587\u6570\u636E\u89E3\u6790\u5931\u8D25\uFF0C\u53EF\u80FD\u8BE5\u63A8\u6587\u53D7\u9650\u6216\u9700\u8981\u767B\u5F55");
    }
    const media = collectVideoMedia(data);
    if (!media.length) throw new JobError("NO_VIDEO", "\u672A\u80FD\u5728\u63A8\u6587\u6570\u636E\u4E2D\u627E\u5230\u89C6\u9891\uFF08\u53EF\u80FD\u662F\u53D7\u9650\u5185\u5BB9\u6216\u9700\u8981\u767B\u5F55\uFF09");
    const m = media[Math.min(Math.max(0, videoIndex || 0), media.length - 1)];
    const picked = pickVariant(m.video_info?.variants || [], targetWidth);
    if (!picked) throw new JobError("NO_VIDEO", "\u8BE5\u89C6\u9891\u6CA1\u6709\u53EF\u7528\u7684 MP4 \u7248\u672C\uFF08\u53EF\u80FD\u4EC5\u63D0\u4F9B HLS\uFF09");
    return picked;
  }
  var JobError = class extends Error {
    constructor(code, message, extra = {}) {
      super(message);
      this.code = code;
      Object.assign(this, extra);
    }
  };
  function filenameFor(req) {
    const base = req.tweetId || req.mediaId || "media";
    return `x-${base}-${req.n || 1}.gif`;
  }
  async function download(url, filename) {
    const id = await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
    if (id === void 0) throw new Error(chrome.runtime.lastError?.message || "\u4E0B\u8F7D\u672A\u542F\u52A8");
    return id;
  }
  async function runJob(req, job, say) {
    const filename = filenameFor(req);
    if (req.kind === "gif-img") {
      if (!/^https:\/\/pbs\.twimg\.com\//.test(req.url || "")) throw new JobError("BAD_URL", "\u4E0D\u652F\u6301\u7684\u56FE\u7247\u5730\u5740");
      say({ type: "progress", stage: "save", pct: 100 });
      const id = await download(req.url, filename);
      return { filename, downloadId: id };
    }
    const settings = await loadSettings();
    say({ type: "progress", stage: "lookup", pct: 0 });
    const mp4 = req.url && /^https:\/\/video\.twimg\.com\//.test(req.url) && /\.mp4(\?|$)/.test(req.url) ? req.url : await lookupMp4(req.tweetId, req.videoIndex, settings.maxWidth);
    await ensureOffscreen();
    const result = await new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
      job.onProgress = (p) => say({ type: "progress", stage: p.stage, pct: p.pct });
      toOffscreen({ type: "convert", jobId: job.id, url: mp4, settings, truncate: !!req.truncate }).catch(
        (e) => reject(new JobError("OFFSCREEN", "\u8F6C\u6362\u8FDB\u7A0B\u542F\u52A8\u5931\u8D25\uFF1A" + (e?.message || e)))
      );
    });
    say({ type: "progress", stage: "save", pct: 100 });
    try {
      const id = await download(result.url, filename);
      downloads.set(id, job.id);
      return { filename, downloadId: id, ...result };
    } catch (e) {
      const r = await toOffscreen({ type: "dataurl", jobId: job.id }).catch(() => null);
      if (r?.ok) {
        try {
          const id = await download(r.dataUrl, filename);
          downloads.set(id, job.id);
          return { filename, downloadId: id, ...result };
        } catch {
          return { filename, fallbackDataUrl: r.dataUrl, ...result };
        }
      }
      throw new JobError("DOWNLOAD_FAILED", "\u4FDD\u5B58\u6587\u4EF6\u5931\u8D25\uFF1A" + (e?.message || e));
    }
  }
  async function cleanupJob(jobId, delayRelease = false) {
    if (!delayRelease) {
      await toOffscreen({ type: "release", jobId }).catch(() => {
      });
    }
    if (!busy && downloads.size === 0) {
      try {
        if (await hasOffscreen()) await chrome.offscreen.closeDocument();
      } catch {
      }
    }
  }
  chrome.downloads.onChanged.addListener((delta) => {
    const jobId = downloads.get(delta.id);
    if (!jobId) return;
    const st = delta.state?.current;
    if (st === "complete" || st === "interrupted") {
      downloads.delete(delta.id);
      cleanupJob(jobId);
    }
  });
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "xgif-job") return;
    let job = null;
    const say = (m) => {
      try {
        port.postMessage(m);
      } catch {
      }
    };
    port.onMessage.addListener(async (msg) => {
      if (msg.type === "cancel") {
        if (job) toOffscreen({ type: "cancel", jobId: job.id }).catch(() => {
        });
        return;
      }
      if (msg.type !== "start") return;
      if (busy) {
        say({ type: "error", code: "BUSY", message: "\u5DF2\u6709\u8F6C\u6362\u4EFB\u52A1\u8FDB\u884C\u4E2D\uFF0C\u8BF7\u7A0D\u5019\u518D\u8BD5" });
        return;
      }
      busy = true;
      job = { id: crypto.randomUUID() };
      jobs.set(job.id, job);
      try {
        const r = await runJob(msg.req, job, say);
        say({
          type: "done",
          filename: r.filename,
          size: r.size,
          truncated: r.truncated,
          fallbackDataUrl: r.fallbackDataUrl
        });
        busy = false;
        if (!r.downloadId) await cleanupJob(job.id);
      } catch (e) {
        busy = false;
        say({
          type: "error",
          code: e.code || "UNKNOWN",
          message: e.message || "\u672A\u77E5\u9519\u8BEF",
          duration: e.duration,
          max: e.max
        });
        await cleanupJob(job.id);
      } finally {
        jobs.delete(job.id);
      }
    });
    port.onDisconnect.addListener(() => {
      if (job && jobs.has(job.id)) toOffscreen({ type: "cancel", jobId: job.id }).catch(() => {
      });
    });
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.target !== "background") return;
    const job = jobs.get(msg.jobId);
    if (!job) return;
    if (msg.type === "progress") job.onProgress?.(msg);
    else if (msg.type === "done") job.resolve?.(msg);
    else if (msg.type === "error") job.reject?.(new JobError(msg.code, msg.message, { duration: msg.duration, max: msg.max }));
  });
})();
