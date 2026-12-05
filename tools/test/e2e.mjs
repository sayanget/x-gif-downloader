// 端到端：真实 Chrome 加载未打包扩展，host-resolver 把 x.com 等域名映射到本地 HTTPS mock 服务器。
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { gifInfo } from './gifinfo.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ext = path.resolve(here, '..', '..', 'extension');
const sample = fs.readFileSync(path.join(here, 'sample.mp4'));
const long = fs.readFileSync(path.join(here, 'long.mp4'));
const tinyGif = fs.readFileSync(path.join(here, 'real.gif'));
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

const MOCK = `<!doctype html><meta charset=utf-8><body style="background:#000">
<div id=feed>
 <article id=a1 style="width:480px;height:270px"><a href="/user/status/1111111111111111111"><time>1h</time></a>
   <div id=w1><video id=v1 src="https://video.twimg.com/tweet_video/test.mp4" loop muted autoplay playsinline width=480></video></div></article>
 <article id=a2><a href="/user/status/2222222222222222222"><time>2h</time></a>
   <div><video id=v2 loop muted playsinline width=320></video></div></article>
 <article id=a3><a href="/user/status/3333333333333333333"><time>3h</time></a>
   <div><img id=i3 src="https://pbs.twimg.com/media/abcDEF.gif" width=300 height=200></div></article>
 <article id=a4><a href="/user/status/4444444444444444444"><time>4h</time></a>
   <div><video id=v4 src="https://video.twimg.com/tweet_video/long.mp4" loop muted playsinline width=320></video></div></article>
</div>
<script>
window.clicks=0; document.addEventListener('click',()=>window.clicks++);
fetch('https://video.twimg.com/ext_tw_video/1/vid/avc1/640x360/sample.mp4').then(r=>r.blob()).then(b=>{document.getElementById('v2').src=URL.createObjectURL(b)});
setTimeout(()=>{const a=document.getElementById('a1').cloneNode(true);a.id='a5';a.querySelector('a').href='/user/status/5555555555555555555';a.querySelector('video').id='v5';a.querySelector('div').id='w5';document.getElementById('feed').appendChild(a)},1500);
</script>`;

const servers = [];
const server = https.createServer({ key: fs.readFileSync(path.join(here, '.certs/k.pem')), cert: fs.readFileSync(path.join(here, '.certs/c.pem')) }, (req, res) => {
  const host = req.headers.host.split(':')[0];
  const u = new URL(req.url, 'https://' + host);
  const cors = { 'access-control-allow-origin': '*' };
  const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'content-length': Buffer.byteLength(body), ...cors }); res.end(body); };
  if (host === 'x.com') return send(200, 'text/html', MOCK);
  if (host === 'video.twimg.com') {
    if (u.pathname.endsWith('long.mp4')) return send(200, 'video/mp4', long);
    return send(200, 'video/mp4', sample);
  }
  if (host === 'pbs.twimg.com') return send(200, 'image/gif', tinyGif);
  if (host === 'cdn.syndication.twimg.com') {
    servers.push(req.url);
    return send(200, 'application/json', JSON.stringify({ mediaDetails: [{ type: 'video', video_info: { variants: [
      { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x.m3u8' },
      { content_type: 'video/mp4', bitrate: 256000, url: 'https://video.twimg.com/ext_tw_video/1/vid/avc1/320x180/low.mp4' },
      { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/ext_tw_video/1/vid/avc1/640x360/mid.mp4' },
      { content_type: 'video/mp4', bitrate: 2176000, url: 'https://video.twimg.com/ext_tw_video/1/vid/avc1/1280x720/hi.mp4' }] } }] }));
  }
  send(404, 'text/plain', 'nf');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'xgif-prof-'));
const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'xgif-dl-'));
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dl, prompt_for_download: false } }));
const hosts = ['x.com', 'video.twimg.com', 'pbs.twimg.com', 'cdn.syndication.twimg.com'];
import { spawn } from 'node:child_process';
const chrome = spawn('/usr/bin/google-chrome', ['--no-sandbox', `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', '--ignore-certificate-errors',
  '--host-resolver-rules=' + hosts.map((h) => `MAP ${h} 127.0.0.1:${port}`).join(','), '--autoplay-policy=no-user-gesture-required', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const wsUrl = await new Promise((res, rej) => {
  let buf = ''; setTimeout(() => rej(new Error('chrome 启动超时: ' + buf)), 20000);
  chrome.stderr.on('data', (d) => { buf += d; const m = buf.match(/ws:\/\/\S+/); if (m) res(m[0]); });
});
const browser = await chromium.connectOverCDP(wsUrl);
const ctx = browser.contexts()[0];
const cdp = await browser.newBrowserCDPSession();
const loaded = await cdp.send('Extensions.loadUnpacked', { path: ext });
console.log('Extensions.loadUnpacked id =', loaded.id);
const ctxClose = async () => { await browser.close().catch(() => {}); chrome.kill(); };
try {
  const id = loaded.id;
  const findSw = () => ctx.serviceWorkers().find((w) => w.url().startsWith(`chrome-extension://${id}/`));
  let sw = findSw();
  for (let i = 0; !sw && i < 60; i++) { await new Promise((r) => setTimeout(r, 250)); sw = findSw(); }
  ok(!!id, `扩展已加载, id=${id}`);

  // ===== 测试 A：转换核心(扩展上下文，offscreen 页面) =====
  const pg = await ctx.newPage();
  await pg.goto(`chrome-extension://${id}/offscreen.html`);
  const run = (url, o) => pg.evaluate(async ({ url, o }) => {
    const prog = [];
    try {
      const r = await globalThis.__xgif.convertMp4ToGif({ url }, { maxWidth: 480, fps: 15, maxDuration: 15, maxSourceMB: 50, ...o }, (p) => prog.push(p.pct));
      const bytes = Array.from(new Uint8Array(await r.blob.arrayBuffer()));
      return { bytes, w: r.width, h: r.height, frames: r.frames, prog };
    } catch (e) { return { err: e.code, msg: e.message }; }
  }, { url, o });
  const base = `https://video.twimg.com/ext_tw_video/1/vid/avc1/640x360/sample.mp4`;
  let r = await run(base, {});
  const gif = Buffer.from(r.bytes || []);
  fs.writeFileSync(path.join(here, 'out-core.gif'), gif);
  const gi = gifInfo(gif);
  console.log('core gifinfo', JSON.stringify({ ...gi, delays: gi.delays.slice(0, 4) }), 'size', gif.length);
  ok(gi.sig === 'GIF89a', '输出以 GIF89a 开头');
  ok(gi.frames === 30 && r.frames === 30, `帧数 = 2s*15fps = 30 (实际 ${gi.frames})`);
  ok(gi.width === 480 && gi.height === 270, `尺寸 640x360 → 480x270 (实际 ${gi.width}x${gi.height})`);
  ok(gi.loop === 0, '无限循环(NETSCAPE2.0 loop=0)');
  ok(gi.trailerOk, 'GIF 以 0x3B 结尾');
  ok(r.prog.length > 5 && r.prog.at(-1) === 100 && r.prog.every((v, i, a) => !i || v >= a[i - 1]), `进度单调递增至 100 (${r.prog.length} 次回调)`);
  r = await run(base, { maxWidth: 320, fps: 10 });
  const g2 = gifInfo(Buffer.from(r.bytes));
  ok(g2.width === 320 && g2.height === 180 && g2.frames === 20, `设置生效: 320x180, 10fps → 20 帧 (实际 ${g2.width}x${g2.height}, ${g2.frames})`);
  r = await run('https://video.twimg.com/tweet_video/long.mp4', {});
  ok(r.err === 'TOO_LONG' && /视频过长，已超过 15 秒上限/.test(r.msg), `长视频提示: ${r.msg}`);
  r = await run('https://video.twimg.com/tweet_video/long.mp4', { truncate: true });
  ok(r.frames === 225, `截断前 15 秒 → 225 帧 (实际 ${r.frames})`);
  r = await run(base, { maxSourceMB: 0.001 });
  ok(r.err === 'SOURCE_TOO_LARGE', `源大小上限: ${r.msg}`);
  await pg.close();

  // ===== 测试 B：内容脚本 + mock X 页面 =====
  const page = await ctx.newPage();
  page.on('console', (m) => { if (/xgif|X GIF/i.test(m.text())) console.log('  [page]', m.text()); });
  await page.goto('https://x.com/home');
  await page.waitForTimeout(2500);
  const count = (sel) => page.locator(sel).count();
  const hosts_ = (id) => page.locator(`#${id} x-gif-dl`).count();
  ok((await hosts_('a1')) === 1, 'tweet_video GIF(a1) 注入 1 个按钮');
  ok((await hosts_('a2')) === 1, 'blob 视频(a2) 注入 1 个按钮');
  ok((await hosts_('a3')) === 1, '真 .gif 图片(a3) 注入 1 个按钮');
  ok((await hosts_('a5')) === 1, 'MutationObserver: 动态追加的 a5 注入按钮');
  await page.evaluate(() => { const f = document.getElementById('feed'); const c = f.firstElementChild; f.appendChild(c.cloneNode(false)); }); // 触发无关变更
  await page.waitForTimeout(3200); // 超过兜底 setInterval
  ok((await count('x-gif-dl')) === 5, `重复扫描后总按钮数仍为 5 (实际 ${await count('x-gif-dl')})`);
  const label = await page.locator('#a1 x-gif-dl >> .label').innerText();
  ok(label === '下载 GIF', `按钮文案: ${label}`);

  await sw.evaluate(() => { globalThis.__dlArgs = []; const o = chrome.downloads.download.bind(chrome.downloads); chrome.downloads.download = (opts) => { __dlArgs.push(opts); return o(opts); }; });
  const names = () => sw.evaluate(() => __dlArgs.map((a) => a.filename));
  const dls = () => sw.evaluate(() => chrome.downloads.search({}));
  const waitDl = async (n) => { for (let i = 0; i < 80; i++) { const d = await dls(); if (d.length >= n && d.slice(0, n).every((x) => x.state === 'complete')) return d; await new Promise((r) => setTimeout(r, 250)); } return dls(); };

  // a1: 点击 -> 转换 -> 下载；同时验证点击没有冒泡到页面
  await page.locator('#a1 x-gif-dl >> button').click();
  const seen = new Set();
  for (let i = 0; i < 60 && !(await page.locator('#a1 x-gif-dl >> .box.done').count()); i++) {
    seen.add(await page.locator('#a1 x-gif-dl >> .label').innerText()); await page.waitForTimeout(100);
  }
  console.log('  a1 按钮状态文案:', [...seen].join(' | '));
  ok((await page.evaluate(() => window.clicks)) === 0, '按钮点击未冒泡到页面/X 的点击处理(clicks=0)');
  let d = await waitDl(1);
  console.log('  download item:', JSON.stringify({ filename: d[0]?.filename, url: d[0]?.url, mime: d[0]?.mime, byExt: d[0]?.byExtensionName }));
  ok((await names())[0] === 'x-1111111111111111111-1.gif' && d[0].state === 'complete', `下载文件名参数/完成: ${(await names())[0]} ${d[0]?.state}`);
  let g = gifInfo(fs.readFileSync(d[0].filename));
  ok(g.sig === 'GIF89a' && g.frames === 30 && g.width === 480, `a1 下载的 GIF: ${g.width}x${g.height} ${g.frames} 帧`);

  // a2: blob → syndication 查询 → 选 mp4 变体
  await page.locator('#a2 x-gif-dl >> button').click();
  d = await waitDl(2);
  const f2 = d[0];
  ok(!!f2 && f2.state === 'complete' && (await names()).includes('x-2222222222222222222-1.gif'), `a2(blob) 下载文件名: ${(await names()).join(', ')}`);
  ok(servers.length >= 1 && /id=2222222222222222222&/.test(servers[0]) && /token=[0-9a-z]+/.test(servers[0]), `syndication 请求: ${servers[0]}`);
  if (f2) { g = gifInfo(fs.readFileSync(f2.filename)); ok(g.frames === 30, `a2 GIF 帧数 ${g.frames}`); }

  // a3: 真 GIF 原样下载
  await page.locator('#a3 x-gif-dl >> button').click();
  d = await waitDl(3);
  const f3 = d[0];
  ok(f3.state === 'complete' && (await names()).includes('x-3333333333333333333-1.gif') && Buffer.compare(fs.readFileSync(f3.filename), tinyGif) === 0, `a3 真 GIF 原样下载(字节一致), 文件名: ${(await names()).at(-1)}`);

  // a4: 20s 视频 → 过长提示 → 仅前 15 秒
  await page.waitForTimeout(500);
  await page.locator('#a4 x-gif-dl >> button').click();
  await page.waitForSelector('#a4 x-gif-dl >> .box.toolong');
  const msg = await page.locator('#a4 x-gif-dl >> .msg').innerText();
  ok(/视频过长，已超过 15 秒上限/.test(msg), `过长提示: ${msg}`);
  await page.locator('#a4 x-gif-dl >> button').click();
  d = await waitDl(4);
  const f4 = d[0];
  ok(gifInfo(fs.readFileSync(f4.filename)).frames === 225 && (await names()).includes('x-4444444444444444444-1.gif'), `a4 仅转前 15 秒 → 225 帧: ${(await names()).at(-1)}`);

  // 错误提示：改坏 syndication 的推文 ID
  await page.evaluate(() => { document.querySelector('#a2 a').href = '/user/status/abc'; });
  await page.locator('#a2 x-gif-dl >> button').click();
  await page.waitForSelector('#a2 x-gif-dl >> .box.err');
  ok(true, '失败态: ' + (await page.locator('#a2 x-gif-dl >> .msg').innerText()));
} catch (e) {
  console.log('FAIL 测试异常:', e.stack || e); fail++;
} finally {
  await ctxClose(); server.close();
}
console.log(fail ? `\n${fail} 项失败` : '\n全部通过');
process.exit(fail ? 1 : 0);
