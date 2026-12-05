// Offscreen 文档：接收后台的转换任务，在本地完成 MP4 -> GIF，把 blob URL 回传给后台下载。
import { convertMp4ToGif, ConvertError } from './convert-core.js';

const results = new Map(); // jobId -> {blob, url}
const aborts = new Map(); // jobId -> AbortController

const toBg = (msg) => chrome.runtime.sendMessage({ target: 'background', ...msg }).catch(() => {});

async function run(msg) {
  const ac = new AbortController();
  aborts.set(msg.jobId, ac);
  try {
    const out = await convertMp4ToGif(
      { url: msg.url },
      { ...msg.settings, truncate: !!msg.truncate },
      (p) => toBg({ type: 'progress', jobId: msg.jobId, ...p }),
      ac.signal,
    );
    const url = URL.createObjectURL(out.blob);
    results.set(msg.jobId, { blob: out.blob, url });
    toBg({
      type: 'done',
      jobId: msg.jobId,
      url,
      size: out.blob.size,
      width: out.width,
      height: out.height,
      frames: out.frames,
      truncated: out.truncated,
    });
  } catch (e) {
    const err = e instanceof ConvertError ? e : new ConvertError('UNKNOWN', '转换失败：' + (e?.message || e));
    toBg({ type: 'error', jobId: msg.jobId, code: err.code, message: err.message, duration: err.duration, max: err.max });
  } finally {
    aborts.delete(msg.jobId);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  switch (msg.type) {
    case 'convert':
      run(msg);
      sendResponse({ ok: true });
      return;
    case 'cancel':
      aborts.get(msg.jobId)?.abort();
      sendResponse({ ok: true });
      return;
    case 'release': {
      const r = results.get(msg.jobId);
      if (r) URL.revokeObjectURL(r.url);
      results.delete(msg.jobId);
      sendResponse({ ok: true });
      return;
    }
    case 'dataurl': {
      const r = results.get(msg.jobId);
      if (!r) return sendResponse({ ok: false });
      const fr = new FileReader();
      fr.onload = () => sendResponse({ ok: true, dataUrl: fr.result });
      fr.onerror = () => sendResponse({ ok: false });
      fr.readAsDataURL(r.blob);
      return true; // 异步响应
    }
  }
});

// 供测试在扩展上下文中直接调用转换核心
globalThis.__xgif = { convertMp4ToGif };
