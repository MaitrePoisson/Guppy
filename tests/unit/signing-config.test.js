const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { missingSigningEnv, message } = require('../../tools/require-signing-env');
const { problemWithSigned } = require('../../tools/verify-signature');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;

test('no certificate or key file is tracked, and .gitignore keeps them out', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
  assert.deepStrictEqual(tracked.filter((f) => /\.(pfx|p12|cer|pem|key)$/i.test(f)), []);
  const ignore = read('.gitignore').split(/\r?\n/);
  for (const p of ['*.pfx', '*.p12', '*.cer', '.signing-test/']) assert.ok(ignore.includes(p), `.gitignore lacks ${p}`);
});

test('electron-builder.yml holds no signing secret', () => {
  const yml = read('electron-builder.yml');
  assert.ok(!/certificate(File|Password)|cscLink|cscKeyPassword|CSC_|\.pfx/i.test(yml));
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

test('npm scripts: dist:signed is strict, installer, deliver and dist:win stay unsigned-capable', () => {
  assert.match(scripts['dist:signed'], /^node tools\/require-signing-env\.js && electron-builder/);
  assert.doesNotMatch(scripts['dist:signed'], /--warn/);
  for (const n of ['installer', 'dist:win']) assert.match(scripts[n], /^node tools\/require-signing-env\.js --warn && electron-builder/);
  assert.match(scripts.deliver, /^npm run installer /);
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
