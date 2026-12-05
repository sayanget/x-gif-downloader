// MP4 -> 动画 GIF 的转换核心。运行在扩展的 offscreen 文档(有 DOM / <video> / canvas)中。
// 流程：fetch 取字节(带大小上限) -> <video> + 定点 seek 抽帧 -> canvas 缩放 -> Worker 量化+编码。

export class ConvertError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

const sleepAbortable = (signal) => {
  if (signal?.aborted) throw new ConvertError('CANCELLED', '已取消');
};

async function fetchMp4(url, capBytes, onPct, signal) {
  let resp;
  try {
    resp = await fetch(url, { credentials: 'omit', signal });
  } catch (e) {
    if (signal?.aborted) throw new ConvertError('CANCELLED', '已取消');
    throw new ConvertError('FETCH_FAILED', '网络错误，无法下载视频');
  }
  if (!resp.ok) throw new ConvertError('FETCH_FAILED', `下载视频失败（HTTP ${resp.status}）`);
  const len = Number(resp.headers.get('content-length')) || 0;
  const tooBig = () =>
    new ConvertError('SOURCE_TOO_LARGE', `源视频过大，超过 ${Math.round(capBytes / 1048576)} MB 上限`);
  if (len > capBytes) {
    resp.body?.cancel();
    throw tooBig();
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    let r;
    try {
      r = await reader.read();
    } catch {
      if (signal?.aborted) throw new ConvertError('CANCELLED', '已取消');
      throw new ConvertError('FETCH_FAILED', '网络中断，视频下载失败');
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
  return new Blob(chunks, { type: 'video/mp4' });
}

function loadVideo(objectUrl, signal) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    const timer = setTimeout(() => fail(new ConvertError('DECODE_FAILED', '视频加载超时')), 20000);
    const cleanup = () => {
      clearTimeout(timer);
      v.onloadeddata = v.onerror = null;
    };
    const fail = (err) => {
      cleanup();
      reject(err);
    };
    v.onerror = () => fail(new ConvertError('DECODE_FAILED', '浏览器无法解码该视频（编码不受支持）'));
    v.onloadeddata = () => {
      cleanup();
      resolve(v);
    };
    signal?.addEventListener('abort', () => fail(new ConvertError('CANCELLED', '已取消')), { once: true });
    v.src = objectUrl;
  });
}

function seekTo(v, t) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      v.removeEventListener('seeked', onSeeked);
      reject(new ConvertError('DECODE_FAILED', '视频定位帧超时'));
    }, 8000);
    const onSeeked = () => {
      clearTimeout(timer);
      resolve();
    };
    v.addEventListener('seeked', onSeeked, { once: true });
    v.currentTime = t;
  });
}

function makeWorkerClient(workerUrl) {
  const worker = new Worker(workerUrl);
  let waiter = null; // 等待下一条特定消息
  let pendingAcks = 0;
  let ackWaiter = null;
  const fail = (err) => {
    if (waiter) waiter.reject(err);
    waiter = null;
  };
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ack') {
      pendingAcks--;
      if (ackWaiter && pendingAcks < 3) {
        ackWaiter();
        ackWaiter = null;
      }
    } else if (m.type === 'error') {
      fail(new ConvertError('ENCODE_FAILED', 'GIF 编码失败：' + m.message));
    } else if (waiter && waiter.type === m.type) {
      const w = waiter;
      waiter = null;
      w.resolve(m);
    }
  };
  worker.onerror = (e) => fail(new ConvertError('ENCODE_FAILED', 'GIF 编码线程出错：' + (e.message || '')));
  const expect = (type) => new Promise((resolve, reject) => (waiter = { type, resolve, reject }));
  return {
    post: (msg, transfer) => worker.postMessage(msg, transfer || []),
    expect,
    async sendFrame(buffer) {
      pendingAcks++;
      worker.postMessage({ type: 'frame', data: buffer }, [buffer]);
      if (pendingAcks >= 3) await new Promise((r) => (ackWaiter = r)); // 背压，限制内存
    },
    async drain() {
      while (pendingAcks > 0) await new Promise((r) => (ackWaiter = r));
    },
    terminate: () => worker.terminate(),
  };
}

/**
 * @param {{url?:string, blob?:Blob}} source
 * @param {{maxWidth:number,fps:number,maxDuration:number,maxSourceMB:number,truncate?:boolean,workerUrl?:string}} opts
 * @param {(p:{stage:string,pct:number})=>void} onProgress  pct: 0-100
 * @param {AbortSignal} [signal]
 */
export async function convertMp4ToGif(source, opts, onProgress = () => {}, signal) {
  const { maxWidth, fps, maxDuration, maxSourceMB, truncate = false, workerUrl = 'dist/gif-worker.js' } = opts;
  const report = (stage, pct) => onProgress({ stage, pct: Math.max(0, Math.min(100, Math.round(pct))) });

  report('download', 0);
  const blob =
    source.blob || (await fetchMp4(source.url, maxSourceMB * 1048576, (f) => report('download', f * 25), signal));
  sleepAbortable(signal);
  report('download', 25);

  const objectUrl = URL.createObjectURL(blob);
  let client = null;
  try {
    const video = await loadVideo(objectUrl, signal);
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || !video.videoWidth) {
      throw new ConvertError('DECODE_FAILED', '无法读取视频信息');
    }
    if (duration > maxDuration + 0.05 && !truncate) {
      throw new ConvertError('TOO_LONG', `视频过长，已超过 ${maxDuration} 秒上限`, { duration, max: maxDuration });
    }
    const useDur = Math.min(duration, maxDuration);
    const total = Math.max(1, Math.floor(useDur * fps));
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(2, Math.round(video.videoWidth * scale));
    const height = Math.max(2, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    const timeOf = (i) => Math.min(i / fps, Math.max(0, duration - 0.04));
    const grab = async (i) => {
      sleepAbortable(signal);
      await seekTo(video, timeOf(i));
      ctx.drawImage(video, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data.buffer;
    };

    client = makeWorkerClient(workerUrl);
    client.post({ type: 'init', width, height, fps, total });

    // 第一遍：均匀采样若干帧生成全局调色板(颜色更稳定、体积更小、无闪烁)
    const samples = Math.min(8, total);
    const sampleBufs = [];
    for (let s = 0; s < samples; s++) {
      sampleBufs.push(await grab(Math.floor((s * (total - 1)) / Math.max(1, samples - 1))));
      report('convert', 25 + (s / samples) * 10);
    }
    const ready = client.expect('ready');
    client.post({ type: 'palette', frames: sampleBufs }, sampleBufs);
    await ready;

    // 第二遍：逐帧抽取并流式编码
    for (let i = 0; i < total; i++) {
      await client.sendFrame(await grab(i));
      if (i % 2 === 0 || i === total - 1) report('convert', 35 + ((i + 1) / total) * 60);
    }
    await client.drain();
    const done = client.expect('done');
    client.post({ type: 'finish' });
    const res = await done;
    report('convert', 100);
    return {
      blob: new Blob([res.bytes], { type: 'image/gif' }),
      width,
      height,
      frames: res.frames,
      duration: useDur,
      truncated: duration > maxDuration + 0.05,
    };
  } finally {
    client?.terminate();
    URL.revokeObjectURL(objectUrl);
  }
}
