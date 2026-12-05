// 设置的默认值、校验、读取。content / background / options 共用。
export const DEFAULTS = Object.freeze({
  maxWidth: 480, // 输出 GIF 最大宽度(px)
  fps: 15, // 帧率
  maxDuration: 15, // 最大时长(秒)
  maxSourceMB: 50, // 源 MP4 大小上限(MB)
});

export const LIMITS = Object.freeze({
  widths: [320, 480, 640],
  fps: [5, 20],
  maxDuration: [1, 60],
  maxSourceMB: [1, 200],
});

// 页面上"短视频"的判定上限(秒)：超过则不显示按钮
export const SHORT_VIDEO_SECONDS = 60;

const clamp = (v, [lo, hi], fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export function sanitizeSettings(raw = {}) {
  const w = Number(raw.maxWidth);
  return {
    maxWidth: LIMITS.widths.includes(w) ? w : DEFAULTS.maxWidth,
    fps: clamp(raw.fps, LIMITS.fps, DEFAULTS.fps),
    maxDuration: clamp(raw.maxDuration, LIMITS.maxDuration, DEFAULTS.maxDuration),
    maxSourceMB: clamp(raw.maxSourceMB, LIMITS.maxSourceMB, DEFAULTS.maxSourceMB),
  };
}

export async function loadSettings() {
  try {
    const got = await chrome.storage.local.get('settings');
    return sanitizeSettings(got.settings || {});
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveSettings(s) {
  const clean = sanitizeSettings(s);
  await chrome.storage.local.set({ settings: clean });
  return clean;
}
