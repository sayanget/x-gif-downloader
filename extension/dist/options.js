(() => {
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __esm = (fn, res, err) => function __init() {
    if (err) throw err[0];
    try {
      return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
    } catch (e) {
      throw err = [e], e;
    }
  };
  var __commonJS = (cb, mod) => function __require() {
    try {
      return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
    } catch (e) {
      throw mod = 0, e;
    }
  };

  // src/shared.js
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
  async function saveSettings(s) {
    const clean = sanitizeSettings(s);
    await chrome.storage.local.set({ settings: clean });
    return clean;
  }
  var DEFAULTS, LIMITS, clamp;
  var init_shared = __esm({
    "src/shared.js"() {
      DEFAULTS = Object.freeze({
        maxWidth: 480,
        // 输出 GIF 最大宽度(px)
        fps: 15,
        // 帧率
        maxDuration: 15,
        // 最大时长(秒)
        maxSourceMB: 50
        // 源 MP4 大小上限(MB)
      });
      LIMITS = Object.freeze({
        widths: [320, 480, 640],
        fps: [5, 20],
        maxDuration: [1, 60],
        maxSourceMB: [1, 200]
      });
      clamp = (v, [lo, hi], fallback) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
      };
    }
  });

  // src/options.js
  var require_options = __commonJS({
    "src/options.js"() {
      init_shared();
      var $ = (id) => document.getElementById(id);
      var fields = ["maxWidth", "fps", "maxDuration", "maxSourceMB"];
      function fill(s) {
        for (const f of fields) $(f).value = String(s[f]);
      }
      function read() {
        const raw = {};
        for (const f of fields) raw[f] = $(f).value;
        return sanitizeSettings(raw);
      }
      (async () => {
        fill(await loadSettings());
        $("save").addEventListener("click", async () => {
          const s = await saveSettings(read());
          fill(s);
          $("status").textContent = "\u5DF2\u4FDD\u5B58 \u2713";
          setTimeout(() => $("status").textContent = "", 1800);
        });
        $("reset").addEventListener("click", async () => {
          fill(await saveSettings(DEFAULTS));
          $("status").textContent = "\u5DF2\u6062\u590D\u9ED8\u8BA4 \u2713";
          setTimeout(() => $("status").textContent = "", 1800);
        });
      })();
    }
  });
  require_options();
})();
