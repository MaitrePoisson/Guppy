// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { missingSigningEnv, message } = require('../../tools/require-signing-env');
const { problemWithSigned } = require('../../tools/verify-signature');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('no certificate or key file is tracked, and .gitignore keeps them out', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
  assert.deepStrictEqual(tracked.filter((f) => /\.(pfx|p12|cer|pem|key)$/i.test(f)), []);
  const ignore = read('.gitignore').split(/\r?\n/);
  for (const p of ['*.pfx', '*.p12', '*.cer', '.signing-test/']) assert.ok(ignore.includes(p), `.gitignore lacks ${p}`);
});

test('missingSigningEnv lists absent and blank variables', () => {
  assert.deepStrictEqual(missingSigningEnv({}), ['CSC_LINK', 'CSC_KEY_PASSWORD']);
  assert.deepStrictEqual(missingSigningEnv({ CSC_LINK: 'a.pfx', CSC_KEY_PASSWORD: '  ' }), ['CSC_KEY_PASSWORD']);
  assert.deepStrictEqual(missingSigningEnv({ CSC_LINK: 'a.pfx', CSC_KEY_PASSWORD: 'x' }), []);
});

test('strict mode fails with a clear message, permissive mode only warns', () => {
  const strict = message({}, true);
  assert.strictEqual(strict.ok, false);
  assert.match(strict.text, /CSC_LINK and CSC_KEY_PASSWORD are not set/);
  assert.match(strict.text, /docs\/SIGNING\.md/);
  const warn = message({}, false);
  assert.strictEqual(warn.ok, true);
  assert.match(warn.text, /Unsigned build/);
  assert.strictEqual(message({ CSC_LINK: 'a', CSC_KEY_PASSWORD: 'b' }, true).ok, true);
});

test('the CLI exits 1 when strict, 0 when permissive', () => {
  const env = { ...process.env, CSC_LINK: '', CSC_KEY_PASSWORD: '' };
  const run = (args) => { try { execFileSync(process.execPath, ['tools/require-signing-env.js', ...args], { cwd: root, env, stdio: 'pipe' }); return 0; } catch (e) { return e.status; } };
  assert.strictEqual(run([]), 1);
  assert.strictEqual(run(['--warn']), 0);
});

test('problemWithSigned accepts untrusted self-signed, rejects NotSigned, HashMismatch and other signers', () => {
  const sig = { status: 'UnknownError', subject: 'CN=Guppy Test Signing', thumbprint: 'ABCD' };
  assert.strictEqual(problemWithSigned(sig, { subject: 'Guppy Test Signing', thumbprint: 'abcd' }), '');
  assert.strictEqual(problemWithSigned({ ...sig, status: 'NotTrusted' }), '');
  assert.match(problemWithSigned({ ...sig, status: 'NotSigned' }), /not signed/);
  assert.match(problemWithSigned({ ...sig, status: 'HashMismatch' }), /altered/);
  assert.match(problemWithSigned(sig, { subject: 'Other' }), /expected CN=Other/);
  assert.match(problemWithSigned(sig, { thumbprint: 'ffff' }), /thumbprint/);
});

test('tauri.conf.json signs through tools/sign-file.js and carries no certificate', () => {
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.deepStrictEqual(conf.bundle.windows.signCommand, { cmd: 'node', args: ['../tools/sign-file.js', '%1'] });
  assert.doesNotMatch(JSON.stringify(conf.bundle.windows), /certificateThumbprint|pfx|password/i);
  assert.strictEqual(JSON.parse(read('package.json')).scripts['installer:signed'], 'node tools/build-tauri-installer.js --strict');
});

test('sign-file leaves the file alone without variables and builds the signtool arguments', () => {
  const { signFile, signtoolArgs, DEFAULT_TIMESTAMP } = require('../../tools/sign-file');
  assert.strictEqual(signFile('x.exe', {}), false);
  assert.deepStrictEqual(signtoolArgs('a.pfx', 'pw', ''), ['sign', '/fd', 'sha256', '/f', 'a.pfx', '/p', 'pw']);
  assert.deepStrictEqual(signtoolArgs('a.pfx', 'pw').slice(-4), ['/tr', DEFAULT_TIMESTAMP, '/td', 'sha256']);
});

test('the signing test is wired into check.sh and rebuilds the Tauri installer', () => {
  assert.match(read('.athanor/check.sh'), /node tools\/test-signing\.js/);
  const script = read('tools/test-signing.js');
  assert.match(script, /tauri\.js/);
  assert.match(script, /GuppySetup\.exe/);
});
