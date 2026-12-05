// 用纯 Node(zlib) 生成 16/32/48/128 PNG 图标：蓝色圆角底 + 白色下载箭头。
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension', 'icons');
fs.mkdirSync(out, { recursive: true });

const crcT = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc = (b) => {
  let c = -1;
  for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (t, d) => {
  const b = Buffer.alloc(12 + d.length);
  b.writeUInt32BE(d.length, 0);
  b.write(t, 4, 'latin1');
  d.copy(b, 8);
  b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length);
  return b;
};

function inRoundRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r), cy = Math.min(Math.max(y, r), 1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inArrow(x, y) {
  if (x >= 0.43 && x <= 0.57 && y >= 0.2 && y <= 0.55) return true; // 竖杆
  if (y >= 0.5 && y <= 0.72) return Math.abs(x - 0.5) <= (0.72 - y) * 1.1 + 0.0; // 箭头
  if (x >= 0.24 && x <= 0.76 && y >= 0.78 && y <= 0.86) return true; // 底托
  return false;
}

function png(size) {
  const S = 4; // 超采样抗锯齿
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let a = 0, white = 0;
      for (let sy = 0; sy < S; sy++)
        for (let sx = 0; sx < S; sx++) {
          const x = (px + (sx + 0.5) / S) / size, y = (py + (sy + 0.5) / S) / size;
          if (inRoundRect(x, y, 0.22)) {
            a++;
            if (inArrow(x, y)) white++;
          }
        }
      const n = S * S, o = py * (size * 4 + 1) + 1 + px * 4;
      const t = a ? white / a : 0;
      raw[o] = Math.round(29 + (255 - 29) * t);
      raw[o + 1] = Math.round(155 + (255 - 155) * t);
      raw[o + 2] = Math.round(240 + (255 - 240) * t);
      raw[o + 3] = Math.round((a / n) * 255);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [16, 32, 48, 128]) fs.writeFileSync(path.join(out, `icon${s}.png`), png(s));
console.log('icons written to', out);
