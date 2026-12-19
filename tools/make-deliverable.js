// Builds deliverable/: zips dist/win-unpacked → Guppy-win-x64.zip (PowerShell Compress-Archive) and copies dist/GuppySetup.exe. Run after `npm run installer`.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
if (process.argv.includes('--tauri')) {
  const tauriSetup = path.join(root, 'dist-tauri', 'GuppySetup.exe');
  if (!fs.existsSync(tauriSetup)) throw new Error('dist-tauri/GuppySetup.exe missing: run npm run installer:tauri');
  fs.copyFileSync(tauriSetup, path.join(root, 'deliverable', 'GuppySetup.exe'));
  console.log('written:', path.join(root, 'deliverable', 'GuppySetup.exe'), (fs.statSync(tauriSetup).size / 1048576).toFixed(1), 'MB');
  process.exit(0);
}
const src = path.join(root, 'dist', 'win-unpacked');
const out = path.join(root, 'deliverable', 'Guppy-win-x64.zip');
const setup = path.join(root, 'dist', 'GuppySetup.exe');
if (!fs.existsSync(path.join(src, 'Guppy.exe'))) throw new Error('dist/win-unpacked/Guppy.exe missing: run npm run installer');
if (!fs.existsSync(setup)) throw new Error('dist/GuppySetup.exe missing: run npm run installer');
fs.copyFileSync(setup, path.join(root, 'deliverable', 'GuppySetup.exe'));
console.log('written:', path.join(root, 'deliverable', 'GuppySetup.exe'), (fs.statSync(setup).size / 1048576).toFixed(0), 'MB');
fs.rmSync(out, { force: true });
execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${src}\*' -DestinationPath '${out}' -CompressionLevel Optimal`], { stdio: 'inherit' });
console.log('written:', out, (fs.statSync(out).size / 1048576).toFixed(0), 'MB');
