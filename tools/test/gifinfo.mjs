// 极简 GIF 解析：签名、尺寸、帧数(图像描述符)、循环、延时。
export function gifInfo(buf) {
  const sig = Buffer.from(buf.subarray(0, 6)).toString('latin1');
  const width = buf.readUInt16LE(6), height = buf.readUInt16LE(8);
  const flags = buf[10];
  let p = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  let frames = 0, loop = null, delays = [];
  const skipSub = () => { while (buf[p] !== 0) p += buf[p] + 1; p++; };
  while (p < buf.length) {
    const b = buf[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = buf[p++];
      if (label === 0xf9) { delays.push(buf.readUInt16LE(p + 2)); }
      if (label === 0xff && Buffer.from(buf.subarray(p + 1, p + 12)).toString() === 'NETSCAPE2.0') loop = buf.readUInt16LE(p + 14);
      skipSub();
    } else if (b === 0x2c) {
      frames++;
      const f = buf[p + 8];
      p += 9;
      if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
      p++; skipSub();
    } else throw new Error('bad block 0x' + b.toString(16) + ' at ' + p);
  }
  return { sig, width, height, frames, loop, delays, trailerOk: buf[buf.length - 1] === 0x3b };
}
if (process.argv[1]?.endsWith('gifinfo.mjs') && process.argv[2]) {
  const fs = await import('node:fs');
  console.log(gifInfo(fs.readFileSync(process.argv[2])));
}
