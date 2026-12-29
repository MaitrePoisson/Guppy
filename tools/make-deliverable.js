// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeFeed } = require('./make-update-feed');
const { signFile } = require('./sign-file');

const root = path.join(__dirname, '..');
const out = path.join(root, 'deliverable');
const setup = path.join(root, 'dist-tauri', 'GuppySetup.exe');
const binary = path.join(root, 'src-tauri', 'target', 'release', 'Guppy.exe');
const version = require(path.join(root, 'src-tauri', 'tauri.conf.json')).version;
const mb = (file) => `${(fs.statSync(file).size / 1048576).toFixed(1)} MiB`;

function portableZip(zip) {
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-portable-'));
  try {
    fs.copyFileSync(binary, path.join(stage, 'Guppy.exe'));
    signFile(path.join(stage, 'Guppy.exe'));
    fs.copyFileSync(path.join(__dirname, 'portable-readme.txt'), path.join(stage, 'README.txt'));
    for (const file of ['LICENSE', 'LICENSE.fr', 'docs/CREDITS.md']) fs.copyFileSync(path.join(root, file), path.join(stage, path.basename(file)));
    const fonts = path.join(root, 'src', 'theme', 'fonts');
    fs.mkdirSync(path.join(stage, 'licenses'));
    for (const file of fs.readdirSync(fonts).filter((name) => name.startsWith('LICENSE-'))) fs.copyFileSync(path.join(fonts, file), path.join(stage, 'licenses', file));
    fs.rmSync(zip, { force: true });
    execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${stage}\\*' -DestinationPath '${zip}' -CompressionLevel Optimal`], { stdio: 'inherit' });
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

for (const file of [setup, binary]) if (!fs.existsSync(file)) throw new Error(`${file} missing: run npm run installer`);
fs.mkdirSync(out, { recursive: true });
for (const stale of fs.readdirSync(out)) if (/^(Guppy-win-x64\.zip|GuppySetup\.exe|latest\.(json|yml))$/.test(stale)) fs.rmSync(path.join(out, stale));
fs.copyFileSync(setup, path.join(out, 'GuppySetup.exe'));
const zip = path.join(out, 'Guppy-win-x64.zip');
portableZip(zip);

const sig = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `Guppy_${version}_x64-setup.exe.sig`);
if (fs.existsSync(sig)) {
  makeFeed({ installer: path.join(out, 'GuppySetup.exe'), sig, outDir: out });
  console.log('written: latest.json, latest.yml');
} else {
  console.log('No updater signature (TAURI_SIGNING_PRIVATE_KEY not set): latest.json and latest.yml not written');
}
console.log('written:', path.join(out, 'GuppySetup.exe'), mb(path.join(out, 'GuppySetup.exe')));
console.log('written:', zip, mb(zip));
if (fs.statSync(zip).size > 15 * 1048576) throw new Error(`${zip} is larger than 15 MiB`);
