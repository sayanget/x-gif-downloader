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
  var DEFAULTS, LIMITS, SHORT_VIDEO_SECONDS, clamp;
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
      SHORT_VIDEO_SECONDS = 60;
      clamp = (v, [lo, hi], fallback) => {
        const n = Math.round(Number(v));
        return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
      };
    }
  });

  // src/content.js
  var require_content = __commonJS({
    "src/content.js"() {
      init_shared();
      if (!window.__xgifLoaded) {
        window.__xgifLoaded = true;
        init();
      }
      function init() {
        const HOST_TAG = "x-gif-dl";
        const STAGE_LABEL = { lookup: "\u89E3\u6790\u4E2D", download: "\u4E0B\u8F7D\u89C6\u9891", convert: "\u8F6C\u6362\u4E2D", save: "\u4FDD\u5B58\u4E2D" };
        const controllers = /* @__PURE__ */ new Set();
        const byMedia = /* @__PURE__ */ new WeakMap();
        const byHost = /* @__PURE__ */ new WeakMap();
        const GIF_MP4_RE = /^https:\/\/video\.twimg\.com\/tweet_video\/([^/?#]+)\.mp4/;
        const THUMB_RE = /^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([^/?#.]+)/;
        function classify(el) {
          if (el instanceof HTMLVideoElement) {
            const src = el.currentSrc || el.src || "";
            let m = src.match(GIF_MP4_RE);
            if (m) return { kind: "gif-mp4", url: src, mediaId: m[1] };
            if (!src && el.poster) {
              m = el.poster.match(THUMB_RE);
              if (m) return { kind: "gif-mp4", url: `https://video.twimg.com/tweet_video/${m[1]}.mp4`, mediaId: m[1] };
            }
            if (/^https:\/\/video\.twimg\.com\/.+\.mp4/.test(src)) {
              return shortEnough(el) ? { kind: "video", url: src } : null;
            }
            if (src.startsWith("blob:") || el.querySelector("source")) {
              return shortEnough(el) ? { kind: "video", url: null } : null;
            }
            return null;
          }
          if (el instanceof HTMLImageElement) {
            const src = el.currentSrc || el.src || "";
            if (!/^https:\/\/pbs\.twimg\.com\//.test(src)) return null;
            let u;
            try {
              u = new URL(src);
            } catch {
              return null;
            }
            const isGif = /\.gif$/i.test(u.pathname) || u.searchParams.get("format") === "gif";
            if (!isGif) return null;
            if (el.complete && el.naturalWidth && el.naturalWidth < 80) return null;
            const base = u.pathname.split("/").pop().replace(/\.[a-z0-9]+$/i, "");
            return { kind: "gif-img", url: src, mediaId: base };
          }
          return null;
        }
        function shortEnough(v) {
          const d = v.duration;
          if (Number.isFinite(d)) return d <= SHORT_VIDEO_SECONDS;
          return v.loop;
        }
        const tweetScope = (el) => el.closest("article") || el.closest('[role="dialog"],[aria-modal="true"]') || document.body;
        function tweetIdFor(el) {
          const art = el.closest("article");
          if (art) {
            const links = [...art.querySelectorAll('a[href*="/status/"]')];
            const withTime = links.find((a) => a.querySelector("time"));
            for (const a of withTime ? [withTime, ...links] : links) {
              const m2 = a.getAttribute("href").match(/\/status\/(\d+)/);
              if (m2 && !/\/(analytics|likes|retweets|quotes|reposts)/.test(a.getAttribute("href"))) return m2[1];
            }
          }
          const m = location.pathname.match(/\/status\/(\d+)/);
          return m ? m[1] : null;
        }
        function describe(el) {
          const info = classify(el);
          if (!info) return null;
          const scope = tweetScope(el);
          const all = [...scope.querySelectorAll("video, img")].filter((x) => classify(x));
          let idx = all.indexOf(el);
          if (idx < 0) idx = 0;
          const videos = all.filter((x) => x instanceof HTMLVideoElement);
          let videoIndex = Math.max(0, videos.indexOf(el));
          let n = idx + 1;
          if (!el.closest("article")) {
            const pm = location.pathname.match(/\/status\/\d+\/(?:photo|video)\/(\d+)/);
            if (pm) n = Number(pm[1]);
            videoIndex = 0;
          }
          return { ...info, tweetId: tweetIdFor(el), n, videoIndex };
        }
        const CSS = `
    :host{all:initial}
    .box{display:flex;flex-direction:column;align-items:flex-start;gap:4px;font:600 13px/1.2 system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif}
    button{all:unset;box-sizing:border-box;position:relative;overflow:hidden;cursor:pointer;display:inline-flex;align-items:center;gap:6px;
      padding:6px 12px;border-radius:999px;color:#fff;background:rgba(15,20,25,.82);border:1px solid rgba(255,255,255,.35);
      box-shadow:0 1px 6px rgba(0,0,0,.45);white-space:nowrap;user-select:none;-webkit-user-select:none;opacity:.92;transition:background .15s,opacity .15s}
    button:hover{opacity:1;background:rgba(29,155,240,.95)}
    button:focus-visible{outline:2px solid #fff;outline-offset:2px}
    .fill{position:absolute;left:0;top:0;bottom:0;width:0;background:rgba(29,155,240,.9);transition:width .2s;z-index:0}
    .label,.ico{position:relative;z-index:1}
    .ico{width:14px;height:14px;flex:none}
    .msg{max-width:260px;padding:5px 9px;border-radius:8px;background:rgba(15,20,25,.9);color:#ffd2d2;font-weight:500;white-space:normal;display:none}
    .msg.show{display:block}
    .err button{background:rgba(190,35,50,.92)}
    .done button{background:rgba(0,150,90,.95)}
    .toolong .msg{color:#ffe9a8}
  `;
        const ICON = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-5-5m5 5l5-5M5 20h14"/></svg>';
        function createController(media) {
          const host = document.createElement(HOST_TAG);
          host.setAttribute("data-xgif-host", "");
          host.style.cssText = "position:absolute!important;top:8px!important;left:8px!important;z-index:2147483000!important;display:block!important;pointer-events:auto!important;";
          const root = host.attachShadow({ mode: "open" });
          root.innerHTML = `<style>${CSS}</style><div class="box"><button type="button" part="btn" title="\u4E0B\u8F7D\u4E3A GIF">${ICON}<span class="fill"></span><span class="label">\u4E0B\u8F7D GIF</span></button><div class="msg" role="status"></div></div>`;
          const box = root.querySelector(".box");
          const btn = root.querySelector("button");
          const label = root.querySelector(".label");
          const fill = root.querySelector(".fill");
          const msgEl = root.querySelector(".msg");
          const ctrl = {
            media,
            host,
            state: "idle",
            port: null,
            timer: null,
            truncateNext: false,
            set(state, text, msg) {
              clearTimeout(ctrl.timer);
              ctrl.state = state;
              box.className = "box " + state;
              label.textContent = text;
              msgEl.textContent = msg || "";
              msgEl.classList.toggle("show", !!msg);
              if (state !== "busy") fill.style.width = "0";
              btn.title = state === "busy" ? "\u70B9\u51FB\u53D6\u6D88" : "\u4E0B\u8F7D\u4E3A GIF";
            },
            idle(delay = 0) {
              clearTimeout(ctrl.timer);
              const f = () => {
                ctrl.truncateNext = false;
                ctrl.set("idle", "\u4E0B\u8F7D GIF");
              };
              delay ? ctrl.timer = setTimeout(f, delay) : f();
            },
            progress(stage, pct) {
              const t = stage === "download" || stage === "convert" ? `${STAGE_LABEL[stage]} ${pct}%` : STAGE_LABEL[stage] + "\u2026";
              ctrl.set("busy", t);
              fill.style.width = (stage === "save" ? 100 : pct) + "%";
            },
            error(text) {
              ctrl.set("err", "\u4E0B\u8F7D\u5931\u8D25", text);
              ctrl.idle(7e3);
            },
            done(text) {
              ctrl.set("done", text || "\u2713 \u5DF2\u5F00\u59CB\u4E0B\u8F7D");
              ctrl.idle(3e3);
            }
          };
          ctrl.onClick = () => onClick(ctrl);
          byHost.set(host, ctrl);
          return ctrl;
        }
        async function onClick(ctrl) {
          if (ctrl.state === "busy") {
            ctrl.port?.postMessage({ type: "cancel" });
            return;
          }
          const info = describe(ctrl.media);
          if (!info) return ctrl.error("\u8BE5\u5A92\u4F53\u6682\u4E0D\u652F\u6301\u4E0B\u8F7D");
          const settings = await loadSettings();
          const truncate = ctrl.truncateNext;
          ctrl.truncateNext = false;
          ctrl.set("busy", "\u51C6\u5907\u4E2D\u2026");
          const d = ctrl.media.duration;
          if (info.kind !== "gif-img" && !truncate && Number.isFinite(d) && d > settings.maxDuration + 0.05) {
            return tooLong(ctrl, settings.maxDuration);
          }
          let port;
          try {
            port = chrome.runtime.connect({ name: "xgif-job" });
          } catch {
            return ctrl.error("\u6269\u5C55\u5DF2\u66F4\u65B0\u6216\u91CD\u65B0\u52A0\u8F7D\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u540E\u91CD\u8BD5");
          }
          ctrl.port = port;
          let finished = false;
          port.onMessage.addListener((m) => {
            if (m.type === "progress") ctrl.progress(m.stage, m.pct);
            else if (m.type === "done") {
              finished = true;
              if (m.fallbackDataUrl) anchorDownload(m.fallbackDataUrl, m.filename);
              ctrl.done(m.truncated ? `\u2713 \u5DF2\u4E0B\u8F7D(\u4EC5\u524D ${settings.maxDuration} \u79D2)` : "\u2713 \u5DF2\u5F00\u59CB\u4E0B\u8F7D");
              port.disconnect();
            } else if (m.type === "error") {
              finished = true;
              if (m.code === "TOO_LONG") tooLong(ctrl, m.max || settings.maxDuration);
              else if (m.code === "CANCELLED") ctrl.idle();
              else ctrl.error(m.message);
              port.disconnect();
            }
          });
          port.onDisconnect.addListener(() => {
            ctrl.port = null;
            if (!finished && ctrl.state === "busy") ctrl.error("\u540E\u53F0\u8FDE\u63A5\u4E2D\u65AD\uFF0C\u8BF7\u91CD\u8BD5");
          });
          port.postMessage({
            type: "start",
            req: {
              kind: info.kind === "gif-img" ? "gif-img" : "mp4",
              url: info.url,
              tweetId: info.tweetId,
              mediaId: info.mediaId,
              n: info.n,
              videoIndex: info.videoIndex,
              truncate
            }
          });
        }
        function tooLong(ctrl, max) {
          ctrl.set("toolong", `\u4EC5\u8F6C\u6362\u524D ${max} \u79D2`, `\u89C6\u9891\u8FC7\u957F\uFF0C\u5DF2\u8D85\u8FC7 ${max} \u79D2\u4E0A\u9650`);
          ctrl.truncateNext = true;
          ctrl.idle(1e4);
        }
        function anchorDownload(url, filename) {
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        const BLOCK = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "touchstart", "touchend", "auxclick", "contextmenu"];
        for (const type of BLOCK) {
          window.addEventListener(
            type,
            (e) => {
              const host = e.composedPath().find((n) => n instanceof Element && n.hasAttribute?.("data-xgif-host"));
              if (!host) return;
              e.stopImmediatePropagation();
              if (type === "click" || type === "dblclick") e.preventDefault();
              if (type === "click") byHost.get(host)?.onClick();
            },
            true
          );
        }
        window.addEventListener(
          "keydown",
          (e) => {
            const host = e.composedPath().find((n) => n instanceof Element && n.hasAttribute?.("data-xgif-host"));
            if (!host) return;
            e.stopPropagation();
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              byHost.get(host)?.onClick();
            }
          },
          true
        );
        function placeHost(ctrl) {
          const media = ctrl.media;
          const parent = media.parentElement;
          if (!parent) return false;
          if (ctrl.host.parentElement === parent && ctrl.host.isConnected) return true;
          if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
          parent.appendChild(ctrl.host);
          return true;
        }
        function removeCtrl(ctrl) {
          ctrl.port?.disconnect();
          clearTimeout(ctrl.timer);
          ctrl.host.remove();
          controllers.delete(ctrl);
          byMedia.delete(ctrl.media);
        }
        function scan() {
          for (const c of [...controllers]) {
            if (!c.media.isConnected || c.state !== "busy" && !classify(c.media)) removeCtrl(c);
          }
          for (const el of document.querySelectorAll('video, img[src*="twimg.com"]')) {
            let ctrl = byMedia.get(el);
            if (ctrl) {
              if (!ctrl.host.isConnected) placeHost(ctrl);
              continue;
            }
            if (!classify(el)) continue;
            if (el.parentElement?.querySelector(`:scope > ${HOST_TAG}`)) continue;
            ctrl = createController(el);
            if (!placeHost(ctrl)) continue;
            controllers.add(ctrl);
            byMedia.set(el, ctrl);
          }
        }
        let scheduled = false;
        function schedule() {
          if (scheduled) return;
          scheduled = true;
          setTimeout(() => {
            scheduled = false;
            try {
              scan();
            } catch (e) {
              console.debug("[X GIF] scan error", e);
            }
          }, 200);
        }
        new MutationObserver(schedule).observe(document.documentElement, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["src", "poster"]
        });
        for (const ev of ["loadedmetadata", "durationchange"]) document.addEventListener(ev, schedule, true);
        setInterval(schedule, 2500);
        scan();
      }
    }
  });
  require_content();
})();
