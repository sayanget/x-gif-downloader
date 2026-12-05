// 内容脚本：在 x.com / twitter.com 的 GIF / 短视频上注入“下载 GIF”按钮。
import { loadSettings, SHORT_VIDEO_SECONDS } from './shared.js';

if (!window.__xgifLoaded) {
  window.__xgifLoaded = true;
  init();
}

function init() {
  const HOST_TAG = 'x-gif-dl';
  const STAGE_LABEL = { lookup: '解析中', download: '下载视频', convert: '转换中', save: '保存中' };
  const controllers = new Set();
  const byMedia = new WeakMap(); // 媒体元素 -> controller
  const byHost = new WeakMap(); // 按钮宿主元素 -> controller

  // ---------- 媒体识别 ----------
  const GIF_MP4_RE = /^https:\/\/video\.twimg\.com\/tweet_video\/([^/?#]+)\.mp4/;
  const THUMB_RE = /^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([^/?#.]+)/;

  function classify(el) {
    if (el instanceof HTMLVideoElement) {
      const src = el.currentSrc || el.src || '';
      let m = src.match(GIF_MP4_RE);
      if (m) return { kind: 'gif-mp4', url: src, mediaId: m[1] };
      if (!src && el.poster) {
        m = el.poster.match(THUMB_RE);
        if (m) return { kind: 'gif-mp4', url: `https://video.twimg.com/tweet_video/${m[1]}.mp4`, mediaId: m[1] };
      }
      if (/^https:\/\/video\.twimg\.com\/.+\.mp4/.test(src)) {
        return shortEnough(el) ? { kind: 'video', url: src } : null;
      }
      // blob: / MSE / HLS：真实 mp4 地址需通过推文 ID 查询
      if (src.startsWith('blob:') || el.querySelector('source')) {
        return shortEnough(el) ? { kind: 'video', url: null } : null;
      }
      return null;
    }
    if (el instanceof HTMLImageElement) {
      const src = el.currentSrc || el.src || '';
      if (!/^https:\/\/pbs\.twimg\.com\//.test(src)) return null;
      let u;
      try {
        u = new URL(src);
      } catch {
        return null;
      }
      const isGif = /\.gif$/i.test(u.pathname) || u.searchParams.get('format') === 'gif';
      if (!isGif) return null;
      if (el.complete && el.naturalWidth && el.naturalWidth < 80) return null;
      const base = u.pathname.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
      return { kind: 'gif-img', url: src, mediaId: base };
    }
    return null;
  }

  function shortEnough(v) {
    const d = v.duration;
    if (Number.isFinite(d)) return d <= SHORT_VIDEO_SECONDS;
    return v.loop; // 时长未知：循环视频先放行，其余等 loadedmetadata 后再判断
  }

  const tweetScope = (el) => el.closest('article') || el.closest('[role="dialog"],[aria-modal="true"]') || document.body;

  function tweetIdFor(el) {
    const art = el.closest('article');
    if (art) {
      const links = [...art.querySelectorAll('a[href*="/status/"]')];
      const withTime = links.find((a) => a.querySelector('time'));
      for (const a of withTime ? [withTime, ...links] : links) {
        const m = a.getAttribute('href').match(/\/status\/(\d+)/);
        if (m && !/\/(analytics|likes|retweets|quotes|reposts)/.test(a.getAttribute('href'))) return m[1];
      }
    }
    const m = location.pathname.match(/\/status\/(\d+)/);
    return m ? m[1] : null;
  }

  function describe(el) {
    const info = classify(el);
    if (!info) return null;
    const scope = tweetScope(el);
    const all = [...scope.querySelectorAll('video, img')].filter((x) => classify(x));
    let idx = all.indexOf(el);
    if (idx < 0) idx = 0;
    const videos = all.filter((x) => x instanceof HTMLVideoElement);
    let videoIndex = Math.max(0, videos.indexOf(el));
    let n = idx + 1;
    // 灯箱：URL 形如 /status/ID/photo/2 或 /video/1，更可靠
    if (!el.closest('article')) {
      const pm = location.pathname.match(/\/status\/\d+\/(?:photo|video)\/(\d+)/);
      if (pm) n = Number(pm[1]);
      videoIndex = 0;
    }
    return { ...info, tweetId: tweetIdFor(el), n, videoIndex };
  }

  // ---------- 按钮 UI ----------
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
  const ICON =
    '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-5-5m5 5l5-5M5 20h14"/></svg>';

  function createController(media) {
    const host = document.createElement(HOST_TAG);
    host.setAttribute('data-xgif-host', '');
    host.style.cssText =
      'position:absolute!important;top:8px!important;left:8px!important;z-index:2147483000!important;display:block!important;pointer-events:auto!important;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="box"><button type="button" part="btn" title="下载为 GIF">${ICON}<span class="fill"></span><span class="label">下载 GIF</span></button><div class="msg" role="status"></div></div>`;
    const box = root.querySelector('.box');
    const btn = root.querySelector('button');
    const label = root.querySelector('.label');
    const fill = root.querySelector('.fill');
    const msgEl = root.querySelector('.msg');

    const ctrl = {
      media,
      host,
      state: 'idle',
      port: null,
      timer: null,
      truncateNext: false,
      set(state, text, msg) {
        clearTimeout(ctrl.timer);
        ctrl.state = state;
        box.className = 'box ' + state;
        label.textContent = text;
        msgEl.textContent = msg || '';
        msgEl.classList.toggle('show', !!msg);
        if (state !== 'busy') fill.style.width = '0';
        btn.title = state === 'busy' ? '点击取消' : '下载为 GIF';
      },
      idle(delay = 0) {
        clearTimeout(ctrl.timer);
        const f = () => {
          ctrl.truncateNext = false;
          ctrl.set('idle', '下载 GIF');
        };
        delay ? (ctrl.timer = setTimeout(f, delay)) : f();
      },
      progress(stage, pct) {
        const t = stage === 'download' || stage === 'convert' ? `${STAGE_LABEL[stage]} ${pct}%` : STAGE_LABEL[stage] + '…';
        ctrl.set('busy', t);
        fill.style.width = (stage === 'save' ? 100 : pct) + '%';
      },
      error(text) {
        ctrl.set('err', '下载失败', text);
        ctrl.idle(7000);
      },
      done(text) {
        ctrl.set('done', text || '✓ 已开始下载');
        ctrl.idle(3000);
      },
    };

    ctrl.onClick = () => onClick(ctrl);
    byHost.set(host, ctrl);
    return ctrl;
  }

  async function onClick(ctrl) {
    if (ctrl.state === 'busy') {
      ctrl.port?.postMessage({ type: 'cancel' });
      return;
    }
    const info = describe(ctrl.media);
    if (!info) return ctrl.error('该媒体暂不支持下载');
    const settings = await loadSettings();
    const truncate = ctrl.truncateNext;
    ctrl.truncateNext = false;
    ctrl.set('busy', '准备中…');

    // 已知时长时先判断，避免白下载
    const d = ctrl.media.duration;
    if (info.kind !== 'gif-img' && !truncate && Number.isFinite(d) && d > settings.maxDuration + 0.05) {
      return tooLong(ctrl, settings.maxDuration);
    }

    let port;
    try {
      port = chrome.runtime.connect({ name: 'xgif-job' });
    } catch {
      return ctrl.error('扩展已更新或重新加载，请刷新页面后重试');
    }
    ctrl.port = port;
    let finished = false;
    port.onMessage.addListener((m) => {
      if (m.type === 'progress') ctrl.progress(m.stage, m.pct);
      else if (m.type === 'done') {
        finished = true;
        if (m.fallbackDataUrl) anchorDownload(m.fallbackDataUrl, m.filename);
        ctrl.done(m.truncated ? `✓ 已下载(仅前 ${settings.maxDuration} 秒)` : '✓ 已开始下载');
        port.disconnect();
      } else if (m.type === 'error') {
        finished = true;
        if (m.code === 'TOO_LONG') tooLong(ctrl, m.max || settings.maxDuration);
        else if (m.code === 'CANCELLED') ctrl.idle();
        else ctrl.error(m.message);
        port.disconnect();
      }
    });
    port.onDisconnect.addListener(() => {
      ctrl.port = null;
      if (!finished && ctrl.state === 'busy') ctrl.error('后台连接中断，请重试');
    });
    port.postMessage({
      type: 'start',
      req: {
        kind: info.kind === 'gif-img' ? 'gif-img' : 'mp4',
        url: info.url,
        tweetId: info.tweetId,
        mediaId: info.mediaId,
        n: info.n,
        videoIndex: info.videoIndex,
        truncate,
      },
    });
  }

  function tooLong(ctrl, max) {
    ctrl.set('toolong', `仅转换前 ${max} 秒`, `视频过长，已超过 ${max} 秒上限`);
    ctrl.truncateNext = true;
    ctrl.idle(10000);
  }

  function anchorDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // 在最早的捕获阶段拦截对按钮的事件，避免 X 自己的点击(打开灯箱/暂停/跳转)被触发
  const BLOCK = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend', 'auxclick', 'contextmenu'];
  for (const type of BLOCK) {
    window.addEventListener(
      type,
      (e) => {
        const host = e.composedPath().find((n) => n instanceof Element && n.hasAttribute?.('data-xgif-host'));
        if (!host) return;
        e.stopImmediatePropagation();
        if (type === 'click' || type === 'dblclick') e.preventDefault();
        if (type === 'click') byHost.get(host)?.onClick();
      },
      true,
    );
  }
  // 键盘(Enter/Space)激活按钮：在 shadow 内触发 click 前拦截 keydown 冒泡
  window.addEventListener(
    'keydown',
    (e) => {
      const host = e.composedPath().find((n) => n instanceof Element && n.hasAttribute?.('data-xgif-host'));
      if (!host) return;
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        byHost.get(host)?.onClick();
      }
    },
    true,
  );

  // ---------- 注入 / 清理 ----------
  function placeHost(ctrl) {
    const media = ctrl.media;
    const parent = media.parentElement;
    if (!parent) return false;
    if (ctrl.host.parentElement === parent && ctrl.host.isConnected) return true;
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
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
      if (!c.media.isConnected || (c.state !== 'busy' && !classify(c.media))) removeCtrl(c);
    }
    for (const el of document.querySelectorAll('video, img[src*="twimg.com"]')) {
      let ctrl = byMedia.get(el);
      if (ctrl) {
        if (!ctrl.host.isConnected) placeHost(ctrl); // React 重渲染后被移除，补回
        continue;
      }
      if (!classify(el)) continue;
      // 同一父节点下已有按钮(例如元素被复用)，不重复注入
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
        console.debug('[X GIF] scan error', e);
      }
    }, 200);
  }

  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src', 'poster'],
  });
  // 媒体事件不冒泡，用捕获监听；时长就绪后可判断是否为短视频
  for (const ev of ['loadedmetadata', 'durationchange']) document.addEventListener(ev, schedule, true);
  setInterval(schedule, 2500); // 兜底
  scan();
}
