const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ALLOWED = new Set([
  'CHANGELOG.md',
  'docs/MIGRATION.md',
  'docs/UPDATES.md',
  'docs/measurements.json',
  'docs/CREDITS.md',
  'tools/build-electron-baseline.js',
  'tools/baseline.js',
  'tools/measure.js',
  'tools/test-update-bridge.js',
  'tools/test-installer.js',
  'tools/make-update-feed.js',
  'tools/check-no-electron.js',
  'tests/unit/check-no-electron.test.js',
  'tests/e2e/polish.spec.js',
  'src-tauri/nsis/hooks.nsh',
  'src-tauri/src/state.rs',
  'src-tauri/src/downloads.rs',
  'src-tauri/src/url.rs',
  'src-tauri/tauri.conf.json'
]);

const PENDING = new Set([
  'README.md',
  'TEST_GUIDE.md',
  'deliverable/README.txt',
  'docs/SIGNING.md',
  'tools/test-signing.js',
  'tools/update-server.js'
]);

const SKIPPED = /(^|\/)package-lock\.json$/;

function offenders(root, files) {
  const found = [];
  for (const file of files) {
    if (ALLOWED.has(file) || PENDING.has(file) || SKIPPED.test(file)) continue;
    const full = path.join(root, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const data = fs.readFileSync(full);
    if (data.includes(0)) continue;
    if (/electron/i.test(data.toString('utf8'))) found.push(file);
  }
  return found;
}

function listFiles(root) {
  const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: root, maxBuffer: 1 << 26 });
  return out.toString('utf8').split('\0').filter(Boolean);
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
  const found = offenders(root, listFiles(root));
  if (found.length) {
    console.error('The word "electron" appears outside the allow list:');
    for (const file of found) console.error('  ' + file);
    process.exit(1);
  }
  console.log('no trace of Electron outside the allow list');
}

module.exports = { offenders, ALLOWED, PENDING };
