import { DEFAULTS, loadSettings, saveSettings, sanitizeSettings } from './shared.js';

const $ = (id) => document.getElementById(id);
const fields = ['maxWidth', 'fps', 'maxDuration', 'maxSourceMB'];

function fill(s) {
  for (const f of fields) $(f).value = String(s[f]);
}
function read() {
  const raw = {};
  for (const f of fields) raw[f] = $(f).value;
  return sanitizeSettings(raw);
}

(async () => {
  fill(await loadSettings());
  $('save').addEventListener('click', async () => {
    const s = await saveSettings(read());
    fill(s);
    $('status').textContent = '已保存 ✓';
    setTimeout(() => ($('status').textContent = ''), 1800);
  });
  $('reset').addEventListener('click', async () => {
    fill(await saveSettings(DEFAULTS));
    $('status').textContent = '已恢复默认 ✓';
    setTimeout(() => ($('status').textContent = ''), 1800);
  });
})();
