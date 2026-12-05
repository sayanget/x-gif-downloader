// 打包：tools/src/* -> extension/dist/*.js (无远程代码，依赖 gifenc 全部内联)
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => path.join(here, 'src', f);
await build({
  entryPoints: {
    background: src('background.js'),
    content: src('content.js'),
    offscreen: src('offscreen.js'),
    'gif-worker': src('gif-worker.js'),
    options: src('options.js'),
  },
  outdir: path.join(here, '..', 'extension', 'dist'),
  bundle: true,
  format: 'iife',
  target: 'chrome109',
  legalComments: 'none',
  logLevel: 'info',
});
