// Zips dist/win-unpacked → deliverable/Guppy-win-x64.zip (PowerShell Compress-Archive). Run after `npm run dist:dir`.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'dist', 'win-unpacked');
const out = path.join(root, 'deliverable', 'Guppy-win-x64.zip');
if (!fs.existsSync(path.join(src, 'Guppy.exe'))) throw new Error('dist/win-unpacked/Guppy.exe missing: run npm run dist:dir');
fs.rmSync(out, { force: true });
execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${src}\*' -DestinationPath '${out}' -CompressionLevel Optimal`], { stdio: 'inherit' });
console.log('written:', out, (fs.statSync(out).size / 1048576).toFixed(0), 'MB');
