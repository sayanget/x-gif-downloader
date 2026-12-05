// GIF 编码 Worker：全局调色板 + 帧间差分(透明像素)，避免阻塞主线程。
import { GIFEncoder, quantize, applyPalette } from 'gifenc';

const TRANSPARENT = 255;
let enc = null;
let palette256 = null;
let palette255 = null;
let prev = null;
let fps = 15;
let frameNo = 0;
let emittedCs = 0;
let w = 0;
let h = 0;

function concat(buffers) {
  const total = buffers.reduce((n, b) => n + b.byteLength, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const b of buffers) {
    out.set(new Uint8Array(b), off);
    off += b.byteLength;
  }
  return out;
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init':
        w = m.width;
        h = m.height;
        fps = m.fps;
        enc = GIFEncoder();
        prev = null;
        frameNo = 0;
        emittedCs = 0;
        break;
      case 'palette': {
        // 用若干采样帧生成 255 色全局调色板，第 256 色保留为透明
        palette255 = quantize(concat(m.frames), 255, { format: 'rgb565' });
        palette256 = palette255.map((c) => c.slice(0, 3));
        while (palette256.length < 256) palette256.push([0, 0, 0]);
        self.postMessage({ type: 'ready' });
        break;
      }
      case 'frame': {
        const rgba = new Uint8Array(m.data);
        const idx = applyPalette(rgba, palette255, 'rgb565');
        let out = idx;
        const first = prev === null;
        if (!first) {
          out = new Uint8Array(idx.length);
          for (let i = 0; i < idx.length; i++) out[i] = idx[i] === prev[i] ? TRANSPARENT : idx[i];
        }
        prev = idx;
        // 累计取整，避免 1000/fps 取整到 1/100 秒造成的速度漂移
        const targetCs = Math.round(((frameNo + 1) * 100) / fps);
        const cs = Math.max(2, targetCs - emittedCs);
        emittedCs += cs;
        frameNo++;
        enc.writeFrame(out, w, h, {
          palette: first ? palette256 : undefined,
          delay: cs * 10,
          repeat: 0,
          transparent: !first,
          transparentIndex: TRANSPARENT,
          dispose: 1,
        });
        self.postMessage({ type: 'ack' });
        break;
      }
      case 'finish': {
        enc.finish();
        const bytes = enc.bytes();
        self.postMessage({ type: 'done', bytes: bytes.buffer, frames: frameNo }, [bytes.buffer]);
        break;
      }
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
