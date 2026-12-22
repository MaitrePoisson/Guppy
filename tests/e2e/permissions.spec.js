// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const ASK = { camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'ask' };

test('permissions: set, read back from disk, survive a relaunch, reset, clear, refuse bad input, announce changes', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-permissions-e2e-'));
  const file = path.join(dir, 'permissions.json');
  const onDisk = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const call = (name, ...args) => g.ui.evaluate(([n, a]) => window.guppy.permissions[n](...a), [name, args]);
    await g.ui.evaluate(() => { window.__changes = 0; return window.guppy.permissions.onChange(() => { window.__changes += 1; }); });
    const changes = () => g.ui.evaluate(() => window.__changes);
    const settled = async (count) => { await until(async () => (await changes()) === count, `${count} change events`); await sleep(300); assert.equal(await changes(), count, 'no extra event'); };

    assert.deepEqual(await call('site', 'https://example.org/page'), ASK);
    assert.deepEqual(await call('list'), []);
    assert.equal(fs.existsSync(file), false, 'reading writes nothing');

    assert.deepEqual(await call('set', 'https://Example.org:8443/a', 'camera', 'allow'), { ...ASK, camera: 'allow' });
    assert.deepEqual(onDisk(), { 'example.org': { camera: 'allow' } });
    await call('set', 'example.org', 'notifications', 'block');
    await call('set', 'other.test', 'geolocation', 'block');
    assert.deepEqual(onDisk(), { 'example.org': { camera: 'allow', notifications: 'block' }, 'other.test': { geolocation: 'block' } });
    assert.deepEqual(await call('site', 'http://example.org'), { ...ASK, camera: 'allow', notifications: 'block' });
    assert.deepEqual(await call('list'), [
      { host: 'example.org', ...ASK, camera: 'allow', notifications: 'block' },
      { host: 'other.test', ...ASK, geolocation: 'block' },
    ]);
    await settled(3);

    await call('set', 'example.org', 'camera', 'allow');
    await settled(3);

    const before = fs.readFileSync(file, 'utf8');
    for (const [host, kind, setting] of [['not a host', 'camera', 'allow'], ['guppy://home', 'camera', 'allow'], ['file:///c:/a.html', 'camera', 'allow'], ['example.org', 'screen', 'allow'], ['example.org', 'camera', 'always'], ['example.org', 'camera', '']]) {
      await assert.rejects(call('set', host, kind, setting), /invalid/, `${host} ${kind} ${setting}`);
    }
    await assert.rejects(call('reset', 'not a host'), /invalid site/);
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'a refused call leaves the file untouched');
    assert.deepEqual(await call('site', 'guppy://home'), ASK);
    await settled(3);

    const internal = async () => g.pages().filter((p) => p.url().startsWith('http://guppy.localhost/')).at(-1);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await until(async () => {
      const p = await internal();
      return p && (await p.evaluate(() => typeof window.guppyInternal?.permissions?.list).catch(() => '')) === 'function' ? p : null;
    }, 'internal page with the permissions API');
    assert.equal((await settings.evaluate(() => window.guppyInternal.permissions.list())).length, 2);
    await settings.evaluate(() => window.guppyInternal.permissions.set('internal.test', 'microphone', 'allow'));
    assert.equal(onDisk()['internal.test'].microphone, 'allow');
    await settled(4);
    await settings.evaluate(() => window.guppyInternal.permissions.reset('internal.test'));
    await settled(5);
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const call = (name, ...args) => g.ui.evaluate(([n, a]) => window.guppy.permissions[n](...a), [name, args]);
    await g.ui.evaluate(() => { window.__changes = 0; return window.guppy.permissions.onChange(() => { window.__changes += 1; }); });
    assert.deepEqual(await call('site', 'example.org'), { ...ASK, camera: 'allow', notifications: 'block' });
    assert.equal((await call('list')).length, 2, 'both sites found after the relaunch');

    assert.equal(await call('reset', 'https://other.test/x'), true);
    assert.equal(await call('reset', 'other.test'), false, 'nothing left to reset');
    assert.deepEqual(onDisk(), { 'example.org': { camera: 'allow', notifications: 'block' } });
    await call('set', 'example.org', 'camera', 'ask');
    await call('set', 'example.org', 'notifications', 'ask');
    assert.deepEqual(onDisk(), {}, 'a site back to ask leaves no entry');
    await call('set', 'a.test', 'camera', 'block');
    await call('set', 'b.test', 'camera', 'block');
    assert.equal(Object.keys(onDisk()).length, 2);
    const seen = await g.ui.evaluate(() => window.__changes);
    await call('clear');
    assert.deepEqual(onDisk(), {});
    assert.deepEqual(await call('list'), []);
    await until(async () => (await g.ui.evaluate(() => window.__changes)) === seen + 1, 'clear announced');
    await call('clear');
    await sleep(300);
    assert.equal(await g.ui.evaluate(() => window.__changes), seen + 1, 'clearing an empty store announces nothing');
  } finally {
    await g.close();
  }
});

const PROBES = {
  camera: `navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'stream'; }, (e) => e.name)`,
  microphone: `navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'stream'; }, (e) => e.name)`,
  geolocation: `new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('position'), (e) => resolve('code ' + e.code), { timeout: 3000 }))`,
  notifications: `Notification.requestPermission()`,
};
const DENIED = { camera: 'NotAllowedError', microphone: 'NotAllowedError', geolocation: 'code 1', notifications: 'denied' };
const ALLOWED = { camera: ['stream'], microphone: ['stream'], geolocation: ['position', 'code 2', 'code 3'], notifications: ['granted'] };

test('permissions: Allow and Block are applied to the asking host at the next request, Ask refuses for now', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>', {
    '/framed': (resources, page) => `<title>Framed</title><body><iframe id="f" allow="camera" src="${page}/"></iframe></body>`,
  });
  const g = await launchApp({ language: 'en' });
  try {
    const set = (host, kind, setting) => g.ui.evaluate(([h, k, v]) => window.guppy.permissions.set(h, k, v), [host, kind, setting]);
    const open = async (url) => {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      const page = await g.page(url);
      await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
      return page;
    };
    const probe = (page, kind) => page.evaluate(PROBES[kind]);
    const local = await open(`${hosts.resources}/`);
    const numeric = await open(`${hosts.page}/`);

    for (const kind of Object.keys(PROBES)) {
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} asks: refused for now`);
      await set('localhost', kind, 'block');
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} blocked`);
      await set('localhost', kind, 'allow');
      assert.ok(ALLOWED[kind].includes(await probe(local, kind)), `${kind} allowed`);
      assert.equal(await probe(numeric, kind), DENIED[kind], `${kind}: 127.0.0.1 is another site`);
      await set('localhost', kind, 'block');
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} blocked again without reload`);
      await set('localhost', kind, 'ask');
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} back to ask`);
    }

    await set('localhost', 'camera', 'allow');
    await set('localhost', 'microphone', 'block');
    assert.equal(await probe(local, 'camera'), 'stream');
    assert.equal(await probe(local, 'microphone'), DENIED.microphone, 'one kind does not leak into another');
    await set('127.0.0.1', 'camera', 'allow');
    assert.equal(await probe(numeric, 'camera'), 'stream');
    await set('localhost', 'camera', 'ask');
    assert.equal(await probe(local, 'camera'), DENIED.camera);
    assert.equal(await probe(numeric, 'camera'), 'stream', 'the other host keeps its own setting');
    await set('127.0.0.1', 'camera', 'ask');

    const framed = await open(`${hosts.resources}/framed`);
    const frame = await until(() => framed.frames().find((f) => f.url().startsWith(hosts.page)), 'cross-host iframe');
    await set('127.0.0.1', 'camera', 'allow');
    assert.equal(await probe(frame, 'camera'), DENIED.camera, 'a framed host cannot grant itself a permission');
    await set('localhost', 'camera', 'allow');
    assert.equal(await probe(frame, 'camera'), 'stream', 'the top-level site decides for its frames');
  } finally {
    await g.close();
    hosts.close();
  }
});
