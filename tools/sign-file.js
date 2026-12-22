// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { missingSigningEnv } = require('./require-signing-env');

const DEFAULT_TIMESTAMP = 'http://timestamp.digicert.com';

function findSigntool(env = process.env) {
  const kits = path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const found = [];
  if (env.TOOLS) found.push(path.join(env.TOOLS, 'windows', 'signtool.exe'));
  if (fs.existsSync(kits)) for (const v of fs.readdirSync(kits).sort().reverse()) found.push(path.join(kits, v, 'x64', 'signtool.exe'));
  const hit = found.find((f) => fs.existsSync(f));
  if (!hit) throw new Error('signtool.exe not found (install the Windows SDK, or put signtool.exe in $TOOLS/windows)');
  return hit;
}

function signtoolArgs(pfx, password, timestamp) {
  const ts = timestamp === undefined ? DEFAULT_TIMESTAMP : timestamp;
  return ['sign', '/fd', 'sha256', '/f', pfx, '/p', password, ...(ts ? ['/tr', ts, '/td', 'sha256'] : [])];
}

function signFile(file, env = process.env) {
  if (missingSigningEnv(env).length) { console.log(`Not signed (CSC_LINK / CSC_KEY_PASSWORD not set): ${path.basename(file)}`); return false; }
  const link = env.CSC_LINK.trim();
  const fromBase64 = !fs.existsSync(link);
  const pfx = fromBase64 ? path.join(require('os').tmpdir(), `guppy-sign-${crypto.randomBytes(6).toString('hex')}.pfx`) : link;
  if (fromBase64) fs.writeFileSync(pfx, Buffer.from(link, 'base64'), { mode: 0o600 });
  try {
    execFileSync(findSigntool(env), [...signtoolArgs(pfx, env.CSC_KEY_PASSWORD, env.GUPPY_TIMESTAMP_URL), file], { stdio: 'pipe' });
  } catch (e) {
    const text = `${e.stdout || ''}${e.stderr || ''}${e.message}`.split(env.CSC_KEY_PASSWORD).join('***');
    throw new Error(`signtool failed for ${file}: ${text.trim().slice(0, 600)}`);
  } finally {
    if (fromBase64) fs.rmSync(pfx, { force: true });
  }
  console.log(`Signed: ${path.basename(file)}`);
  return true;
}

module.exports = { findSigntool, signtoolArgs, signFile, DEFAULT_TIMESTAMP };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node tools/sign-file.js FILE'); process.exit(2); }
  try { signFile(file); } catch (e) { console.error(e.message); process.exit(1); }
}
