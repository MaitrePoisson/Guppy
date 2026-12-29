// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, '.build', 'ui');

const FILES = ['index.html', 'styles.css', 'renderer.js'];
const DIRS = ['src/internal', 'src/find', 'src/clip', 'src/devtools', 'src/split', 'src/palette', 'src/menu', 'src/suggest', 'src/auth', 'src/permission', 'src/i18n', 'src/theme'];

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

function listHtml(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listHtml(full);
    return entry.name.endsWith('.html') ? [full] : [];
  });
}

function patchHtml(file) {
  const html = fs.readFileSync(file, 'utf8');
  const csp = /(http-equiv="Content-Security-Policy" content="[^"]*)"/;
  if (!csp.test(html)) throw new Error(path.relative(out, file) + ': Content-Security-Policy meta not found');
  const flat = path.dirname(file) === path.join(out, 'src', 'internal') || path.dirname(file) === out;
  const src = flat ? 'tauri-bridge.js' : '../../tauri-bridge.js';
  const withCsp = html.replace(csp, '$1; connect-src ipc: http://ipc.localhost"');
  const patched = withCsp.replace('<script', '<script src="' + src + '"></script><script');
  if (patched === withCsp) throw new Error(path.relative(out, file) + ': no script tag to precede');
  fs.writeFileSync(file, patched);
}

function checkLinks(file) {
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)) {
    if (!fs.existsSync(path.join(path.dirname(file), match[1]))) throw new Error(path.relative(out, file) + ': stylesheet not found: ' + match[1]);
  }
}

function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
  for (const d of DIRS) copyDir(path.join(root, d), path.join(out, d));
  for (const dir of [out, path.join(out, 'src', 'internal')]) fs.copyFileSync(path.join(root, 'tauri-bridge.js'), path.join(dir, 'tauri-bridge.js'));
  for (const f of fs.readdirSync(path.join(root, 'src/theme')).filter((n) => n.endsWith('.css') || n === 'icons.svg')) fs.copyFileSync(path.join(root, 'src/theme', f), path.join(out, 'src', 'internal', f));
  for (const f of fs.readdirSync(path.join(root, 'src/theme/fonts')).filter((n) => n.endsWith('.woff2'))) for (const dir of ['theme', 'internal']) fs.copyFileSync(path.join(root, 'src/theme/fonts', f), path.join(out, 'src', dir, f));
  listHtml(out).forEach(patchHtml);
  listHtml(out).forEach(checkLinks);
  return out;
}

if (require.main === module) console.log(`UI : ${path.relative(root, build())}`);
module.exports = { build };
