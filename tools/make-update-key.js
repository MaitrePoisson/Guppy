// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const CONF = path.join(root, 'src-tauri', 'tauri.conf.json');

function makeKey({ out, password = '', writeConfig = true, conf = CONF }) {
  if (!out) throw new Error('--out <private key file> is required');
  if (path.resolve(out).toLowerCase().startsWith(root.toLowerCase() + path.sep)) throw new Error('the private key must be written outside the repository');
  if (fs.existsSync(out)) throw new Error(`${out} already exists: refusing to overwrite a key (move it first)`);
  const cli = require.resolve('@tauri-apps/cli/tauri.js');
  const r = spawnSync(process.execPath, [cli, 'signer', 'generate', '--ci', '-p', password, '-w', out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`tauri signer generate failed: ${(r.stderr || r.stdout).slice(-300)}`);
  const pubkey = fs.readFileSync(out + '.pub', 'utf8').trim();
  if (writeConfig) {
    const json = JSON.parse(fs.readFileSync(conf, 'utf8'));
    json.plugins.updater.pubkey = pubkey;
    fs.writeFileSync(conf, JSON.stringify(json, null, 2) + '\n');
  }
  return { pubkey, privateKeyFile: out };
}

module.exports = { makeKey };

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1]; };
  try {
    const { privateKeyFile } = makeKey({ out: opt('--out'), password: process.env[opt('--password-env') || 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD'] || '', writeConfig: !a.includes('--no-config') });
    console.log(`Private key written to ${privateKeyFile} (keep it and its password safe: without them no update can be published).`);
    if (!a.includes('--no-config')) console.log('Public key written to src-tauri/tauri.conf.json: commit that file.');
  } catch (e) { console.error(e.message); process.exit(1); }
}
