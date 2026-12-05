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

  // src/convert-core.js
  async function fetchMp4(url, capBytes, onPct, signal) {
    let resp;
    try {
      resp = await fetch(url, { credentials: "omit", signal });
    } catch (e) {
      if (signal?.aborted) throw new ConvertError("CANCELLED", "\u5DF2\u53D6\u6D88");
      throw new ConvertError("FETCH_FAILED", "\u7F51\u7EDC\u9519\u8BEF\uFF0C\u65E0\u6CD5\u4E0B\u8F7D\u89C6\u9891");
    }
    if (!resp.ok) throw new ConvertError("FETCH_FAILED", `\u4E0B\u8F7D\u89C6\u9891\u5931\u8D25\uFF08HTTP ${resp.status}\uFF09`);
    const len = Number(resp.headers.get("content-length")) || 0;
    const tooBig = () => new ConvertError("SOURCE_TOO_LARGE", `\u6E90\u89C6\u9891\u8FC7\u5927\uFF0C\u8D85\u8FC7 ${Math.round(capBytes / 1048576)} MB \u4E0A\u9650`);
    if (len > capBytes) {
      resp.body?.cancel();
      throw tooBig();
    }
    const reader = resp.body.getReader();
    const chunks = [];
    let got = 0;
    for (; ; ) {
      let r;
      try {
        r = await reader.read();
      } catch {
        if (signal?.aborted) throw new ConvertError("CANCELLED", "\u5DF2\u53D6\u6D88");
        throw new ConvertError("FETCH_FAILED", "\u7F51\u7EDC\u4E2D\u65AD\uFF0C\u89C6\u9891\u4E0B\u8F7D\u5931\u8D25");
      }
      if (r.done) break;
      chunks.push(r.value);
      got += r.value.byteLength;
      if (got > capBytes) {
        reader.cancel();
        throw tooBig();
      }
      onPct(len ? got / len : Math.min(0.9, got / capBytes));
    }
    return new Blob(chunks, { type: "video/mp4" });
  }
  function loadVideo(objectUrl, signal) {
    return new Promise((resolve, reject) => {
      const v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      const timer = setTimeout(() => fail(new ConvertError("DECODE_FAILED", "\u89C6\u9891\u52A0\u8F7D\u8D85\u65F6")), 2e4);
      const cleanup = () => {
        clearTimeout(timer);
        v.onloadeddata = v.onerror = null;
      };
      const fail = (err) => {
        cleanup();
        reject(err);
      };
      v.onerror = () => fail(new ConvertError("DECODE_FAILED", "\u6D4F\u89C8\u5668\u65E0\u6CD5\u89E3\u7801\u8BE5\u89C6\u9891\uFF08\u7F16\u7801\u4E0D\u53D7\u652F\u6301\uFF09"));
      v.onloadeddata = () => {
        cleanup();
        resolve(v);
      };
      signal?.addEventListener("abort", () => fail(new ConvertError("CANCELLED", "\u5DF2\u53D6\u6D88")), { once: true });
      v.src = objectUrl;
    });
  }
  function seekTo(v, t) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        v.removeEventListener("seeked", onSeeked);
        reject(new ConvertError("DECODE_FAILED", "\u89C6\u9891\u5B9A\u4F4D\u5E27\u8D85\u65F6"));
      }, 8e3);
      const onSeeked = () => {
        clearTimeout(timer);
        resolve();
      };
      v.addEventListener("seeked", onSeeked, { once: true });
      v.currentTime = t;
    });
  }
  function makeWorkerClient(workerUrl) {
    const worker = new Worker(workerUrl);
    let waiter = null;
    let pendingAcks = 0;
    let ackWaiter = null;
    const fail = (err) => {
      if (waiter) waiter.reject(err);
      waiter = null;
    };
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === "ack") {
        pendingAcks--;
        if (ackWaiter && pendingAcks < 3) {
          ackWaiter();
          ackWaiter = null;
        }
      } else if (m.type === "error") {
        fail(new ConvertError("ENCODE_FAILED", "GIF \u7F16\u7801\u5931\u8D25\uFF1A" + m.message));
      } else if (waiter && waiter.type === m.type) {
        const w = waiter;
        waiter = null;
        w.resolve(m);
      }
    };
    worker.onerror = (e) => fail(new ConvertError("ENCODE_FAILED", "GIF \u7F16\u7801\u7EBF\u7A0B\u51FA\u9519\uFF1A" + (e.message || "")));
    const expect = (type) => new Promise((resolve, reject) => waiter = { type, resolve, reject });
    return {
      post: (msg, transfer) => worker.postMessage(msg, transfer || []),
      expect,
      async sendFrame(buffer) {
        pendingAcks++;
        worker.postMessage({ type: "frame", data: buffer }, [buffer]);
        if (pendingAcks >= 3) await new Promise((r) => ackWaiter = r);
      },
      async drain() {
        while (pendingAcks > 0) await new Promise((r) => ackWaiter = r);
      },
      terminate: () => worker.terminate()
    };
  }
  async function convertMp4ToGif(source, opts, onProgress = () => {
  }, signal) {
    const { maxWidth, fps, maxDuration, maxSourceMB, truncate = false, workerUrl = "dist/gif-worker.js" } = opts;
    const report = (stage, pct) => onProgress({ stage, pct: Math.max(0, Math.min(100, Math.round(pct))) });
    report("download", 0);
    const blob = source.blob || await fetchMp4(source.url, maxSourceMB * 1048576, (f) => report("download", f * 25), signal);
    sleepAbortable(signal);
    report("download", 25);
    const objectUrl = URL.createObjectURL(blob);
    let client = null;
    try {
      const video = await loadVideo(objectUrl, signal);
      const duration = video.duration;
      if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth) {
        throw new ConvertError("DECODE_FAILED", "\u65E0\u6CD5\u8BFB\u53D6\u89C6\u9891\u4FE1\u606F");
      }
      if (duration > maxDuration + 0.05 && !truncate) {
        throw new ConvertError("TOO_LONG", `\u89C6\u9891\u8FC7\u957F\uFF0C\u5DF2\u8D85\u8FC7 ${maxDuration} \u79D2\u4E0A\u9650`, { duration, max: maxDuration });
      }
      const useDur = Math.min(duration, maxDuration);
      const total = Math.max(1, Math.floor(useDur * fps));
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const width = Math.max(2, Math.round(video.videoWidth * scale));
      const height = Math.max(2, Math.round(video.videoHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.imageSmoothingQuality = "high";
      const timeOf = (i) => Math.min(i / fps, Math.max(0, duration - 0.04));
      const grab = async (i) => {
        sleepAbortable(signal);
        await seekTo(video, timeOf(i));
        ctx.drawImage(video, 0, 0, width, height);
        return ctx.getImageData(0, 0, width, height).data.buffer;
      };
      client = makeWorkerClient(workerUrl);
      client.post({ type: "init", width, height, fps, total });
      const samples = Math.min(8, total);
      const sampleBufs = [];
      for (let s = 0; s < samples; s++) {
        sampleBufs.push(await grab(Math.floor(s * (total - 1) / Math.max(1, samples - 1))));
        report("convert", 25 + s / samples * 10);
      }
      const ready = client.expect("ready");
      client.post({ type: "palette", frames: sampleBufs }, sampleBufs);
      await ready;
      for (let i = 0; i < total; i++) {
        await client.sendFrame(await grab(i));
        if (i % 2 === 0 || i === total - 1) report("convert", 35 + (i + 1) / total * 60);
      }
      await client.drain();
      const done = client.expect("done");
      client.post({ type: "finish" });
      const res = await done;
      report("convert", 100);
      return {
        blob: new Blob([res.bytes], { type: "image/gif" }),
        width,
        height,
        frames: res.frames,
        duration: useDur,
        truncated: duration > maxDuration + 0.05
      };
    } finally {
      client?.terminate();
      URL.revokeObjectURL(objectUrl);
    }
  }
  var ConvertError, sleepAbortable;
  var init_convert_core = __esm({
    "src/convert-core.js"() {
      ConvertError = class extends Error {
        constructor(code, message, extra = {}) {
          super(message);
          this.code = code;
          Object.assign(this, extra);
        }
      };
      sleepAbortable = (signal) => {
        if (signal?.aborted) throw new ConvertError("CANCELLED", "\u5DF2\u53D6\u6D88");
      };
    }
  });

  // src/offscreen.js
  var require_offscreen = __commonJS({
    "src/offscreen.js"() {
      init_convert_core();
      var results = /* @__PURE__ */ new Map();
      var aborts = /* @__PURE__ */ new Map();
      var toBg = (msg) => chrome.runtime.sendMessage({ target: "background", ...msg }).catch(() => {
      });
      async function run(msg) {
        const ac = new AbortController();
        aborts.set(msg.jobId, ac);
        try {
          const out = await convertMp4ToGif(
            { url: msg.url },
            { ...msg.settings, truncate: !!msg.truncate },
            (p) => toBg({ type: "progress", jobId: msg.jobId, ...p }),
            ac.signal
          );
          const url = URL.createObjectURL(out.blob);
          results.set(msg.jobId, { blob: out.blob, url });
          toBg({
            type: "done",
            jobId: msg.jobId,
            url,
            size: out.blob.size,
            width: out.width,
            height: out.height,
            frames: out.frames,
            truncated: out.truncated
          });
        } catch (e) {
          const err = e instanceof ConvertError ? e : new ConvertError("UNKNOWN", "\u8F6C\u6362\u5931\u8D25\uFF1A" + (e?.message || e));
          toBg({ type: "error", jobId: msg.jobId, code: err.code, message: err.message, duration: err.duration, max: err.max });
        } finally {
          aborts.delete(msg.jobId);
        }
      }
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.target !== "offscreen") return;
        switch (msg.type) {
          case "convert":
            run(msg);
            sendResponse({ ok: true });
            return;
          case "cancel":
            aborts.get(msg.jobId)?.abort();
            sendResponse({ ok: true });
            return;
          case "release": {
            const r = results.get(msg.jobId);
            if (r) URL.revokeObjectURL(r.url);
            results.delete(msg.jobId);
            sendResponse({ ok: true });
            return;
          }
          case "dataurl": {
            const r = results.get(msg.jobId);
            if (!r) return sendResponse({ ok: false });
            const fr = new FileReader();
            fr.onload = () => sendResponse({ ok: true, dataUrl: fr.result });
            fr.onerror = () => sendResponse({ ok: false });
            fr.readAsDataURL(r.blob);
            return true;
          }
        }
      });
      globalThis.__xgif = { convertMp4ToGif };
    }
  });
  require_offscreen();
})();
