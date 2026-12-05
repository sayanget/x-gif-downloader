// 校验 manifest.json：可解析、MV3、所有引用文件存在、HTML 内无远程脚本。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'extension');
let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };

let m;
try { m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8')); ok(true, 'manifest.json 可解析'); }
catch (e) { ok(false, 'manifest.json 解析失败: ' + e.message); process.exit(1); }

ok(m.manifest_version === 3, 'manifest_version === 3');
const refs = new Set();
Object.values(m.icons || {}).forEach((f) => refs.add(f));
Object.values(m.action?.default_icon || {}).forEach((f) => refs.add(f));
if (m.action?.default_popup) refs.add(m.action.default_popup);
if (m.options_ui?.page) refs.add(m.options_ui.page);
if (m.background?.service_worker) refs.add(m.background.service_worker);
for (const cs of m.content_scripts || []) [...(cs.js || []), ...(cs.css || [])].forEach((f) => refs.add(f));
refs.add('offscreen.html'); // 由 chrome.offscreen.createDocument 引用

// HTML 内引用的 script/link
for (const f of [...refs].filter((f) => f.endsWith('.html'))) {
  const p = path.join(ext, f);
  if (!fs.existsSync(p)) continue;
  const html = fs.readFileSync(p, 'utf8');
  for (const r of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    ok(!/^(https?:)?\/\//.test(r[1]), `${f}: 无远程引用 (${r[1]})`);
    refs.add(r[1]);
  }
  ok(!/<script(?![^>]*\bsrc=)[^>]*>[^<]/.test(html), `${f}: 无内联脚本`);
}
// 打包产物中 Worker 路径
refs.add('dist/gif-worker.js');
for (const f of refs) ok(fs.existsSync(path.join(ext, f)), `文件存在: ${f}`);

const perms = new Set(m.permissions);
for (const p of ['downloads', 'storage', 'offscreen']) ok(perms.has(p), `permission: ${p}`);
ok(m.permissions.length === 3, '权限最小化(仅 3 项)');
ok(!/unsafe-eval|https?:\/\//.test(m.content_security_policy?.extension_pages || ''), 'CSP 无 unsafe-eval / 远程源');

// dist 中不应有对远程脚本的动态加载
for (const f of fs.readdirSync(path.join(ext, 'dist'))) {
  const s = fs.readFileSync(path.join(ext, 'dist', f), 'utf8');
  ok(!/importScripts\(\s*['"]https?:|import\(\s*['"]https?:|\beval\(|new Function\(/.test(s), `dist/${f}: 无 eval / 远程脚本加载`);
}
console.log(fail ? `\n${fail} 项失败` : '\n全部通过');
process.exit(fail ? 1 : 0);
