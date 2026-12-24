// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');
const { makeKey } = require('../../tools/make-update-key');
const { makeFeed } = require('../../tools/make-update-feed');
const { startUpdateServer } = require('../../tools/update-server');
const { verify, parsePublicKey } = require('../../tools/minisign');

const root = path.join(__dirname, '..', '..');
const cli = require.resolve('@tauri-apps/cli/tauri.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-feed-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const installer = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(4096)]);
const installerFile = path.join(dir, 'GuppySetup.exe');
fs.writeFileSync(installerFile, installer);
const sign = (keyFile, file, password = '') => {
  const r = spawnSync(process.execPath, [cli, 'signer', 'sign', '-f', keyFile, '-p', password, file], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  return fs.readFileSync(file + '.sig', 'utf8').trim();
};
const { pubkey } = makeKey({ out: path.join(dir, 'a.key'), writeConfig: false });
const signature = sign(path.join(dir, 'a.key'), installerFile);
const conf = path.join(dir, 'tauri.conf.json');
const realConf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'));
fs.writeFileSync(conf, JSON.stringify({ ...realConf, plugins: { updater: { ...realConf.plugins.updater, pubkey } } }));

test('the real configuration holds a minisign public key and no endpoint is plain http', () => {
  const { keyId, key } = parsePublicKey(realConf.plugins.updater.pubkey);
  assert.strictEqual(keyId.length, 8);
  assert.strictEqual(key.length, 32);
  assert.ok(realConf.plugins.updater.endpoints.every((e) => e.startsWith('https://')));
});

test('latest.json has the fields of tauri-plugin-updater', () => {
  const out = path.join(dir, 'feed');
  makeFeed({ installer: installerFile, outDir: out, conf, notes: 'Notes', baseUrl: 'https://example.org/dl/', date: new Date('2026-12-19T10:00:00Z') });
  const json = JSON.parse(fs.readFileSync(path.join(out, 'latest.json'), 'utf8'));
  assert.strictEqual(json.version, realConf.version);
  assert.strictEqual(json.notes, 'Notes');
  assert.strictEqual(json.pub_date, '2026-12-19T10:00:00.000Z');
  assert.deepStrictEqual(json.platforms, { 'windows-x86_64': { signature, url: 'https://example.org/dl/GuppySetup.exe' } });
});

test('latest.yml carries the version, the path, the size and the sha512 of the installer', () => {
  const yml = fs.readFileSync(path.join(dir, 'feed', 'latest.yml'), 'utf8');
  const sum = crypto.createHash('sha512').update(installer).digest('base64');
  const field = (name) => yml.match(new RegExp('^\\s*(?:- )?' + name + ': (.+)$', 'm'))[1].replace(/^['"]|['"]$/g, '');
  assert.strictEqual(field('version'), realConf.version);
  assert.strictEqual(field('path'), 'GuppySetup.exe');
  assert.strictEqual(field('url'), 'GuppySetup.exe');
  assert.strictEqual(field('sha512'), sum);
  assert.strictEqual(Number(field('size')), installer.length);
});

test('the signature accepts the installer, refuses it changed by one byte, and refuses another key', () => {
  assert.ok(verify(pubkey, signature, installer).trustedComment.includes('GuppySetup.exe'));
  for (const at of [0, installer.length >> 1, installer.length - 1]) {
    const bad = Buffer.from(installer);
    bad[at] ^= 1;
    assert.throws(() => verify(pubkey, signature, bad), /does not match/);
  }
  const other = makeKey({ out: path.join(dir, 'b.key'), writeConfig: false });
  assert.throws(() => verify(other.pubkey, signature, installer), /another key/);
  assert.throws(() => verify(pubkey, 'bm90IGEgc2ln', installer), /not a minisign signature/);
});

test('a signature with a forged trusted comment is refused', () => {
  const lines = Buffer.from(signature, 'base64').toString().split('\n');
  lines[2] = 'trusted comment: timestamp:1\tfile:evil.exe';
  assert.throws(() => verify(pubkey, Buffer.from(lines.join('\n')).toString('base64'), installer), /trusted comment/);
});

test('the feed is not written for a signature of another file or key', () => {
  const copy = path.join(dir, 'Other.exe');
  fs.writeFileSync(copy, Buffer.concat([installer, Buffer.from('x')]));
  fs.writeFileSync(copy + '.sig', signature);
  const out = path.join(dir, 'refused');
  assert.throws(() => makeFeed({ installer: copy, outDir: out, conf }), /does not match/);
  assert.ok(!fs.existsSync(out));
  assert.throws(() => makeFeed({ installer: installerFile, outDir: out, conf: path.join(root, 'src-tauri', 'tauri.conf.json') }), /another key/);
});

test('the key tool refuses to write the private key inside the repository or over a key', () => {
  assert.throws(() => makeKey({ out: path.join(root, 'x.key'), writeConfig: false }), /outside the repository/);
  assert.throws(() => makeKey({ out: path.join(dir, 'a.key'), writeConfig: false }), /already exists/);
});

test('a password-protected key signs with TAURI_SIGNING_PRIVATE_KEY_PASSWORD semantics', () => {
  const k = makeKey({ out: path.join(dir, 'c.key'), password: 'pw', writeConfig: false });
  const f = path.join(dir, 'P.exe');
  fs.writeFileSync(f, installer);
  assert.ok(verify(k.pubkey, sign(path.join(dir, 'c.key'), f, 'pw'), installer));
});

test('the update server serves both feeds and the package, or a package changed by one byte', async () => {
  for (const tamper of [false, true]) {
    const s = await startUpdateServer({ version: '9.9.9', pkg: installer, signature, tamper });
    try {
      const json = await (await fetch(`${s.url}/latest.json`)).json();
      const entry = json.platforms['windows-x86_64'];
      assert.strictEqual(entry.url, `${s.url}/GuppySetup.exe`);
      const body = Buffer.from(await (await fetch(entry.url)).arrayBuffer());
      assert.strictEqual(body.length, installer.length);
      if (tamper) assert.throws(() => verify(pubkey, entry.signature, body), /does not match/);
      else assert.ok(verify(pubkey, entry.signature, body));
      assert.match(await (await fetch(`${s.url}/latest.yml`)).text(), /^version: 9\.9\.9$/m);
    } finally { await s.close(); }
  }
});

test('no tracked file holds a private signing key', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const secret = fs.readFileSync(path.join(dir, 'a.key'), 'utf8').trim();
  const patterns = [Buffer.from('untrusted comment: rsign encrypted secret key').toString('base64').slice(0, 40), 'rsign encrypted secret key', 'RWRTY0Iy', secret.slice(0, 60)];
  for (const f of files) {
    const p = path.join(root, f);
    if (!fs.existsSync(p) || fs.statSync(p).size > 5e6 || /\.(png|ico|icns|exe|dll|woff2?|zip|node)$/i.test(f)) continue;
    const text = fs.readFileSync(p, 'latin1');
    if (f === 'tests/unit/update-feed.test.js') continue;
    for (const pat of patterns) assert.ok(!text.includes(pat), `${f} contains a private key marker`);
  }
});

test('the update server can fail on purpose: feed status, package status, silence, cut body, bad signature', async () => {
  const get = (url) => fetch(url, { signal: AbortSignal.timeout(700) });
  const serve = (options) => startUpdateServer({ version: '9.9.9', pkg: installer, signature, ...options });
  let s = await serve({ status: 500 });
  try {
    assert.strictEqual((await get(`${s.url}/latest.json`)).status, 500);
    assert.strictEqual((await get(`${s.url}/GuppySetup.exe`)).status, 200);
  } finally { await s.close(); }
  s = await serve({ packageStatus: 500 });
  try {
    assert.strictEqual((await get(`${s.url}/latest.json`)).status, 200);
    assert.strictEqual((await get(`${s.url}/GuppySetup.exe`)).status, 500);
  } finally { await s.close(); }
  s = await serve({ hang: true });
  try {
    await assert.rejects(get(`${s.url}/latest.json`), /timeout|abort/i);
    assert.strictEqual((await get(`${s.url}/GuppySetup.exe`)).status, 200);
  } finally { await s.close(); }
  s = await serve({ truncate: true });
  try {
    const res = await get(`${s.url}/GuppySetup.exe`);
    assert.strictEqual(Number(res.headers.get('content-length')), installer.length);
    await assert.rejects(res.arrayBuffer());
  } finally { await s.close(); }
  s = await serve({ badSignature: true });
  try {
    const entry = (await (await get(`${s.url}/latest.json`)).json()).platforms['windows-x86_64'];
    assert.throws(() => verify(pubkey, entry.signature, installer), /not a minisign signature/);
  } finally { await s.close(); }
});
