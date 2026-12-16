const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, '.build', 'ui');

const FILES = ['index.html', 'styles.css', 'renderer.js'];
const DIRS = ['src/internal', 'src/find', 'src/auth', 'src/i18n'];
const SKIP = /preload\.js$/;

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else if (!SKIP.test(entry.name)) fs.copyFileSync(src, dst);
  }
}

function allowTauriIpc(file) {
  const html = fs.readFileSync(file, 'utf8');
  const patched = html.replace("frame-src 'none'", "frame-src 'none'; connect-src ipc: http://ipc.localhost");
  if (patched === html) throw new Error('index.html: CSP frame-src directive not found');
  fs.writeFileSync(file, patched);
}

function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(out, f));
  allowTauriIpc(path.join(out, 'index.html'));
  for (const d of DIRS) copyDir(path.join(root, d), path.join(out, d));
  return out;
}

if (require.main === module) console.log(`UI : ${path.relative(root, build())}`);
module.exports = { build };
