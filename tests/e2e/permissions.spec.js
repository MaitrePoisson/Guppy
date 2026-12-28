// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');
const FR = require('../../src/i18n/locales/fr.json');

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
const BOTH = `navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'stream'; }, (e) => e.name)`;
const invokeIn = (g, name, args) => g.ui.evaluate(([n, a]) => window.__TAURI__.core.invoke(n, a), [name, args]);
const pendingPrompts = (g) => invokeIn(g, 'test_permission_list');

async function askAndAnswer(g, page, kind, answer) {
  const result = page.evaluate(PROBES[kind]);
  const found = await until(async () => (await pendingPrompts(g)).find((p) => p.kind === kind), `${kind} prompt`);
  await invokeIn(g, 'test_permission_answer', { id: found.id, answer });
  return result;
}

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
    const asked = (page, kind) => askAndAnswer(g, page, kind, 'dismiss');
    const local = await open(`${hosts.resources}/`);
    const numeric = await open(`${hosts.page}/`);

    for (const kind of Object.keys(PROBES)) {
      assert.equal(await asked(local, kind), DENIED[kind], `${kind} asks: dismissed is a refusal`);
      await set('localhost', kind, 'block');
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} blocked`);
      await set('localhost', kind, 'allow');
      assert.ok(ALLOWED[kind].includes(await probe(local, kind)), `${kind} allowed`);
      assert.equal(await asked(numeric, kind), DENIED[kind], `${kind}: 127.0.0.1 is another site`);
      await set('localhost', kind, 'block');
      assert.equal(await probe(local, kind), DENIED[kind], `${kind} blocked again without reload`);
      await set('localhost', kind, 'ask');
      assert.equal(await asked(local, kind), DENIED[kind], `${kind} back to ask`);
    }

    await set('localhost', 'camera', 'allow');
    await set('localhost', 'microphone', 'block');
    assert.equal(await probe(local, 'camera'), 'stream');
    assert.equal(await probe(local, 'microphone'), DENIED.microphone, 'one kind does not leak into another');
    await set('127.0.0.1', 'camera', 'allow');
    assert.equal(await probe(numeric, 'camera'), 'stream');
    await set('localhost', 'camera', 'ask');
    assert.equal(await asked(local, 'camera'), DENIED.camera);
    assert.equal(await probe(numeric, 'camera'), 'stream', 'the other host keeps its own setting');
    await set('127.0.0.1', 'camera', 'ask');

    const framed = await open(`${hosts.resources}/framed`);
    const frame = await until(() => framed.frames().find((f) => f.url().startsWith(hosts.page)), 'cross-host iframe');
    await set('127.0.0.1', 'camera', 'allow');
    assert.equal(await asked(frame, 'camera'), DENIED.camera, 'a framed host cannot grant itself a permission');
    await set('localhost', 'camera', 'allow');
    assert.equal(await probe(frame, 'camera'), 'stream', 'the top-level site decides for its frames');
  } finally {
    await g.close();
    hosts.close();
  }
});

const STILL = Symbol('still waiting');

test('permissions: an Ask request waits for the answer, which is remembered; dismissing refuses without remembering', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  const g = await launchApp({ language: 'en' });
  try {
    const site = (host) => g.ui.evaluate((h) => window.guppy.permissions.site(h), host);
    const open = async (url) => {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      const page = await g.page(url);
      await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
      return page;
    };
    const waiting = (promise) => Promise.race([promise, sleep(1500).then(() => STILL)]);
    const local = await open(`${hosts.resources}/`);

    const first = local.evaluate(PROBES.camera);
    const [prompt] = await until(async () => { const list = await pendingPrompts(g); return list.length ? list : null; }, 'camera prompt');
    assert.equal(prompt.host, 'localhost');
    assert.equal(prompt.kind, 'camera');
    assert.equal(prompt.active, true);
    assert.equal(await waiting(first), STILL, 'the request waits for the answer');
    assert.equal(await g.ui.evaluate(() => 1 + 1), 2, 'the interface stays responsive');
    assert.deepEqual(await pendingPrompts(g), [prompt]);
    await invokeIn(g, 'test_permission_answer', { id: prompt.id, answer: 'allow' });
    assert.equal(await first, 'stream');
    assert.equal((await site('localhost')).camera, 'allow', 'Allow is remembered');
    assert.deepEqual(await pendingPrompts(g), []);
    assert.equal(await waiting(local.evaluate(PROBES.camera)), 'stream', 'no question once allowed');
    await assert.rejects(invokeIn(g, 'test_permission_answer', { id: prompt.id, answer: 'allow' }), /no such prompt/);
    await assert.rejects(invokeIn(g, 'test_permission_answer', { id: 1, answer: 'maybe' }), /unknown answer/);

    assert.equal(await askAndAnswer(g, local, 'microphone', 'block'), DENIED.microphone);
    assert.equal((await site('localhost')).microphone, 'block', 'Block is remembered');
    assert.equal(await waiting(local.evaluate(PROBES.microphone)), DENIED.microphone, 'no question once blocked');

    assert.equal(await askAndAnswer(g, local, 'notifications', 'dismiss'), DENIED.notifications);
    assert.equal((await site('localhost')).notifications, 'ask', 'a dismissed question leaves the setting');
    assert.equal(await askAndAnswer(g, local, 'notifications', 'dismiss'), DENIED.notifications, 'and is asked again');
    assert.deepEqual(await pendingPrompts(g), []);

    await g.ui.evaluate(() => window.guppy.permissions.reset('localhost'));
    const both = local.evaluate(BOTH);
    const pair = await until(async () => { const list = await pendingPrompts(g); return list.length === 2 ? list : null; }, 'two prompts');
    assert.deepEqual(pair.map((p) => p.active).sort(), [false, true], 'one question at a time per window');
    const byKind = Object.fromEntries(pair.map((p) => [p.kind, p]));
    assert.deepEqual(Object.keys(byKind).sort(), ['camera', 'microphone']);
    await invokeIn(g, 'test_permission_answer', { id: byKind.camera.id, answer: 'allow' });
    assert.equal(await waiting(both), STILL, 'the other question is still waiting');
    const rest = await pendingPrompts(g);
    assert.deepEqual(rest.map((p) => [p.kind, p.active]), [['microphone', true]]);
    await invokeIn(g, 'test_permission_answer', { id: byKind.microphone.id, answer: 'block' });
    assert.equal(await both, 'NotAllowedError', 'one refusal refuses the whole request');
    assert.deepEqual({ ...(await site('localhost')) }, { camera: 'allow', microphone: 'block', geolocation: 'ask', notifications: 'ask' });
    assert.deepEqual(await pendingPrompts(g), []);
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions: one answer settles the same question in other tabs; a closed or moved tab refuses its questions quietly', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  const g = await launchApp({ language: 'en' });
  try {
    const errors = [];
    g.ui.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const open = async (url) => {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      const page = await g.page(url);
      await until(async () => (await tabs()).every((t) => !t.loading), 'tab loaded');
      return { page, id: (await tabs()).find((t) => t.active).id };
    };
    const count = async (n) => until(async () => (await pendingPrompts(g)).length === n, `${n} prompts`);
    const one = await open(`${hosts.resources}/`);
    const two = await open(`${hosts.resources}/?second`);

    const a = one.page.evaluate(PROBES.camera);
    const b = two.page.evaluate(PROBES.camera);
    await count(2);
    const [first] = await pendingPrompts(g);
    await invokeIn(g, 'test_permission_answer', { id: first.id, answer: 'allow' });
    assert.deepEqual(await Promise.all([a, b]), ['stream', 'stream'], 'Allow settles the other tab too');
    assert.deepEqual(await pendingPrompts(g), []);
    await g.ui.evaluate(() => window.guppy.permissions.reset('localhost'));

    const closing = one.page.evaluate(PROBES.microphone).catch(() => 'gone');
    const kept = two.page.evaluate(PROBES.notifications);
    await count(2);
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), one.id);
    await count(1);
    assert.ok(['gone', DENIED.microphone].includes(await closing), 'a closed tab is refused or gone');
    assert.equal((await pendingPrompts(g))[0].kind, 'notifications', 'the other tab keeps its question');
    await invokeIn(g, 'test_permission_answer', { id: (await pendingPrompts(g))[0].id, answer: 'dismiss' });
    assert.equal(await kept, DENIED.notifications);

    const moving = two.page.evaluate(PROBES.camera).catch(() => 'gone');
    await count(1);
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: two.id, u: hosts.page + '/' });
    await count(0);
    assert.equal(await moving, 'gone');
    const numeric = await g.page(hosts.page + '/');
    assert.equal(await askAndAnswer(g, numeric, 'camera', 'dismiss'), DENIED.camera, 'the new site is asked on its own');

    const same = numeric.evaluate(PROBES.notifications).catch(() => 'gone');
    await count(1);
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: two.id, u: hosts.page + '/other' });
    await sleep(1000);
    assert.equal((await pendingPrompts(g)).length, 1, 'a page of the same host keeps the question');
    await invokeIn(g, 'test_permission_answer', { id: (await pendingPrompts(g))[0].id, answer: 'dismiss' });
    assert.equal(await same, 'gone');
    assert.deepEqual(errors, [], 'no console error');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions: a prompt opens its own window, one at a time; answering, closing and the command policy', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  const g = await launchApp({ language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const site = (host) => g.ui.evaluate((h) => window.guppy.permissions.site(h), host);
    const open = async (url) => {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      const page = await g.page(url);
      await until(async () => (await tabs()).every((t) => !t.loading), 'tab loaded');
      return { page, id: (await tabs()).find((t) => t.active).id };
    };
    const dialogs = () => g.pages().filter((p) => p.url().includes('permission.html'));
    const shown = async (count) => until(async () => {
      const found = dialogs();
      if (found.length !== count) return null;
      const ready = await Promise.all(found.map((p) => p.evaluate(() => document.getElementById('question').textContent !== '').catch(() => false)));
      return ready.every(Boolean) ? found : null;
    }, `${count} prompt windows`);
    const info = (dialog) => dialog.evaluate(() => window.guppyPermission.info());
    const click = (dialog, id) => dialog.evaluate((i) => document.getElementById(i).click(), id);

    const one = await open(`${hosts.resources}/`);
    const other = await open(`${hosts.resources}/?other`);
    assert.equal((await tabs()).find((t) => t.active).id, other.id);
    const both = one.page.evaluate(BOTH);
    const [first] = await shown(1);
    assert.equal((await tabs()).find((t) => t.active).id, one.id, 'the asking tab is brought forward');
    const found = await info(first);
    assert.equal(found.host, 'localhost');
    assert.equal(found.title, 'Top');
    assert.ok(['camera', 'microphone'].includes(found.kind));
    assert.equal(typeof found.i18n.lang, 'string');
    await until(async () => (await pendingPrompts(g)).length === 2, 'second prompt queued');
    await sleep(500);
    assert.equal(dialogs().length, 1, 'one window per browser window, the next one waits');
    for (const command of ['permissions_set', 'permissions_list', 'tabs_list', 'auth_answer', 'test_permission_answer', 'test_quit']) {
      await assert.rejects(first.evaluate((c) => window.__TAURI__.core.invoke(c, { host: 'localhost', kind: 'camera', setting: 'allow', id: 1, answer: 'allow', credentials: null }), command), /not allowed|not found|forbidden/i, command);
    }
    assert.equal((await site('localhost'))[found.kind], 'ask', 'the prompt window could not change a setting');
    await assert.rejects(first.evaluate(() => window.guppyPermission.answer('maybe')), /unknown answer/);

    await click(first, 'allow');
    const second = await until(async () => {
      const [only, ...extra] = dialogs();
      const next = only && !extra.length ? await info(only).catch(() => null) : null;
      return next && next.kind !== found.kind ? only : null;
    }, 'the next question opens after the answer');
    assert.equal((await site('localhost'))[found.kind], 'allow', 'Allow through the window is remembered');
    await invokeIn(g, 'test_close_window', { label: await second.evaluate(() => window.__TAURI__.webview.getCurrentWebview().label) });
    assert.equal(await both, 'NotAllowedError', 'closing the window refuses the whole request');
    await shown(0);
    const left = found.kind === 'camera' ? 'microphone' : 'camera';
    assert.equal((await site('localhost'))[left], 'ask', 'closing remembers nothing');
    assert.deepEqual(await pendingPrompts(g), []);

    assert.equal(await one.page.evaluate(PROBES[found.kind]), 'stream', 'no window once allowed');
    assert.equal(dialogs().length, 0);
    const again = one.page.evaluate(PROBES[left]);
    const [third] = await shown(1);
    await click(third, 'block');
    assert.equal(await again, 'NotAllowedError');
    assert.equal((await site('localhost'))[left], 'block');
    const pending = one.page.evaluate(PROBES.notifications);
    await shown(1);
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), one.id);
    await shown(0);
    assert.ok(['gone', DENIED.notifications].includes(await pending.catch(() => 'gone')), 'the question of a closed tab is refused');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions: the prompt window asks in the chosen language, names the tab, focuses Block, and Escape refuses without remembering', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  const g = await launchApp({ language: 'en' });
  try {
    const site = (host) => g.ui.evaluate((h) => window.guppy.permissions.site(h), host);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${hosts.resources}/`);
    const page = await g.page(`${hosts.resources}/`);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
    const prompt = async (kind) => {
      const probe = page.evaluate(PROBES[kind]);
      const dialog = await until(async () => {
        const found = g.pages().find((p) => p.url().includes('permission.html'));
        return found && (await found.evaluate(() => document.getElementById('question').textContent !== '').catch(() => false)) ? found : null;
      }, `${kind} prompt window`);
      return { probe, dialog };
    };
    const read = (dialog) => dialog.evaluate(() => ({ text: document.getElementById('question').textContent, tab: document.getElementById('tab').textContent, title: document.title, focus: document.activeElement.id, buttons: [...document.querySelectorAll('button')].map((b) => b.textContent) }));
    const say = { camera: 'localhost wants to use your camera', microphone: 'localhost wants to use your microphone', geolocation: 'localhost wants to know your location', notifications: 'localhost wants to show notifications' };

    for (const kind of Object.keys(say)) {
      const { probe, dialog } = await prompt(kind);
      const shown = await read(dialog);
      assert.deepEqual({ ...shown }, { text: say[kind], tab: 'Tab: Top', title: 'Permission request', focus: 'block', buttons: ['Block', 'Allow'] }, kind);
      assert.notEqual(await dialog.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gp-bg').trim()), '', 'theme tokens loaded');
      if (kind === 'camera') await g.screenshot('permission-prompt', dialog).catch(() => {});
      await dialog.keyboard.press('Escape').catch(() => {});
      assert.equal(await probe, DENIED[kind], `Escape refuses ${kind}`);
      assert.equal((await site('localhost'))[kind], 'ask', 'Escape remembers nothing');
      const again = await prompt(kind);
      await again.dialog.evaluate(() => document.getElementById('allow').click());
      assert.ok(ALLOWED[kind].includes(await again.probe), `Allow grants ${kind}`);
      assert.equal((await site('localhost'))[kind], 'allow');
    }

    await g.ui.evaluate(() => window.guppy.permissions.reset('localhost'));
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await g.ui.evaluate(() => window.guppy.i18n.get())).lang === 'fr', 'language switched');
    const { probe, dialog } = await prompt('camera');
    assert.deepEqual({ ...(await read(dialog)) }, { text: FR['permission.camera'].replace('{host}', 'localhost'), tab: FR['permission.tab'].replace('{title}', 'Top'), title: FR['permission.title'], focus: 'block', buttons: [FR['permission.block'], FR['permission.allow']] });
    await g.screenshot('permission-prompt-fr', dialog).catch(() => {});
    await dialog.evaluate(() => document.getElementById('block').click());
    assert.equal(await probe, DENIED.camera);
    assert.equal((await site('localhost')).camera, 'block');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions: the lock in the address bar follows the store, the tab and the navigation', { timeout: 300000 }, async () => {
  const server = require('http').createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<title>Lock</title><body>lock</body>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const a = `http://localhost:${port}/`, b = `http://127.0.0.1:${port}/`;
  const g = await launchApp({ userDataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-lock-e2e-')), language: 'en' });
  try {
    const set = (host, kind, setting) => g.ui.evaluate(([h, k, s]) => window.guppy.permissions.set(h, k, s), [host, kind, setting]);
    const lock = () => g.ui.evaluate(() => { const el = document.getElementById('lock'); return { state: el.dataset.state, title: el.title, label: el.ariaLabel, visible: el.getBoundingClientRect().width > 0, tag: el.tagName, tab: el.tabIndex }; });
    const stateIs = (want) => until(async () => (await lock()).state === want && lock(), `lock ${want}`);
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());

    const home = await lock();
    assert.deepEqual({ ...home }, { state: 'default', title: 'Site permissions', label: 'Site permissions', visible: true, tag: 'BUTTON', tab: 0 }, 'visible on guppy://home, neutral');
    await set('localhost', 'camera', 'allow');
    assert.equal((await lock()).state, 'default', 'a guppy:// page stays neutral');

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), a);
    const custom = await stateIs('custom');
    assert.equal(custom.title, 'Site permissions (customised)');
    assert.equal(custom.label, custom.title);
    await set('localhost', 'microphone', 'block');
    assert.equal((await stateIs('blocked')).title, 'Site permissions (some blocked)');
    await g.screenshot('permissions-lock').catch(() => {});

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), b);
    await stateIs('default');
    const [first, second] = await until(async () => { const t = await tabs(); return t.length === 3 && t.slice(1); }, 'two site tabs');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), first.id);
    await stateIs('blocked');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), second.id);
    await stateIs('default');
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [second.id, a]);
    await stateIs('blocked');

    await g.ui.evaluate(() => window.guppy.permissions.reset('localhost'));
    assert.equal((await stateIs('default')).title, 'Site permissions');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await lock()).title === 'Autorisations du site', 'lock title in French');
  } finally {
    await g.close();
    server.close();
  }
});

test('permissions: the lock opens a native panel whose choices change the store, tick the real state and are honoured by the next request', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Panel</title><body>panel</body>');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-lock-menu-e2e-'));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const onDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'permissions.json'), 'utf8')); } catch { return {}; } };
    const lockState = () => g.ui.evaluate(() => document.getElementById('lock').dataset.state);
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const openMenu = async () => {
      await invokeIn(g, 'test_context_menu');
      await g.ui.locator('#lock').click();
      return until(async () => { const m = await invokeIn(g, 'test_context_menu'); return m && m.entries ? m : null; }, 'lock menu requested');
    };
    const subs = (m) => m.entries.filter((e) => e.type === 'submenu');
    const ticked = (sub) => sub.items.filter((i) => i.checked).map((i) => i.label);
    const pick = (id) => invokeIn(g, 'test_context_pick', { id });

    const internal = await openMenu();
    assert.deepEqual(internal.entries.map((e) => [e.id, e.label, e.enabled]), [['perm:none', 'This page has no site permissions', false]], 'guppy:// page: one inactive line');

    const url = `${hosts.resources}/`;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    const page = await g.page(url);
    await until(async () => (await tabs()).every((t) => !t.loading), 'tab loaded');
    const first = await openMenu();
    const items = first.entries.filter((e) => e.type === 'item');
    assert.deepEqual([items[0].label, items[0].enabled], ['localhost', false], 'the title is the host, inactive');
    assert.deepEqual(subs(first).map((s) => s.label), ['Camera: Ask', 'Microphone: Ask', 'Location: Ask', 'Notifications: Ask']);
    assert.deepEqual(subs(first).map(ticked), [['Ask'], ['Ask'], ['Ask'], ['Ask']]);
    assert.deepEqual(items.slice(1).map((i) => i.label), ['Reset this site', 'All site permissions']);
    assert.deepEqual(subs(first)[0].items.map((i) => i.label), ['Ask', 'Allow', 'Block']);

    assert.equal(await pick('perm:set:camera:block:localhost'), true);
    await until(() => onDisk().localhost?.camera === 'block', 'camera blocked on disk');
    assert.deepEqual(onDisk(), { localhost: { camera: 'block' } });
    await until(async () => (await lockState()) === 'blocked', 'lock turns blocked');
    const second = await openMenu();
    assert.equal(subs(second)[0].label, 'Camera: Block');
    assert.deepEqual(ticked(subs(second)[0]), ['Block']);
    assert.equal(await page.evaluate(PROBES.camera), 'NotAllowedError', 'the next request is refused');

    await pick('perm:set:camera:allow:localhost');
    await until(() => onDisk().localhost?.camera === 'allow', 'camera allowed on disk');
    assert.equal(await page.evaluate(PROBES.camera), 'stream', 'the next request is granted');
    await until(async () => (await lockState()) === 'custom', 'lock turns custom');

    assert.equal(await pick('perm:reset:localhost'), true);
    await until(() => !onDisk().localhost, 'reset on disk');
    await until(async () => (await lockState()) === 'default', 'lock back to default');
    assert.deepEqual(subs(await openMenu()).map(ticked), [['Ask'], ['Ask'], ['Ask'], ['Ask']]);

    assert.equal(await pick('perm:all'), true);
    await until(async () => (await tabs()).some((t) => t.url === 'guppy://settings#permissions'), 'settings opened at the permissions section');
    assert.equal(await pick('perm:set:mouse:allow:localhost'), false, 'an unknown kind is refused');

    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await g.ui.evaluate(() => document.documentElement.lang)) === 'fr', 'French applied');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === url).id);
    const fr = await openMenu();
    assert.deepEqual(subs(fr).map((s) => s.label), ['camera', 'microphone', 'geolocation', 'notifications'].map((kind) => FR['lock.kindState'].replace('{kind}', FR[`lock.kind.${kind}`]).replace('{state}', FR['lock.state.ask'])));
    assert.deepEqual(fr.entries.filter((e) => e.type === 'item').slice(1).map((i) => i.label), [FR['lock.reset'], FR['lock.all']]);
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions: the settings page lists the stored sites, resets one, clears all, follows changes and speaks French', { timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-perm-settings-e2e-'));
  const file = path.join(dir, 'permissions.json');
  const onDisk = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {});
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const call = (name, ...args) => g.ui.evaluate(([n, a]) => window.guppy.permissions[n](...a), [name, args]);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings#permissions'));
    const page = await until(() => g.page('guppy.localhost/settings').catch(() => null), 'settings page');
    const rows = () => page.evaluate(() => [...document.querySelectorAll('#perm-body tr')].map((tr) => [...tr.children].slice(0, 5).map((c) => c.textContent)));
    const empty = () => page.evaluate(() => !document.getElementById('perm-empty').hidden && document.getElementById('perm-empty').textContent);
    await until(async () => (await empty()) === 'No site has stored permissions.', 'empty message');
    await until(() => page.evaluate(() => document.getElementById('perm-table').hidden && document.getElementById('perm-clear').hidden), 'no table, no Clear all when empty');

    await call('set', 'one.test', 'camera', 'allow');
    await call('set', 'two.test', 'geolocation', 'block');
    await until(async () => (await rows()).length === 2, 'both sites appear (live)');
    assert.deepEqual(await rows(), [['one.test', 'Allow', 'Ask', 'Ask', 'Ask'], ['two.test', 'Ask', 'Ask', 'Block', 'Ask']]);
    assert.equal(await empty(), false);
    await g.screenshot('permissions-settings', page).catch(() => {});

    await page.locator('#perm-body tr', { hasText: 'one.test' }).locator('button', { hasText: /^Reset$/ }).click();
    await until(async () => (await rows()).length === 1, 'one site left');
    assert.deepEqual(onDisk(), { 'two.test': { geolocation: 'block' } });
    assert.equal((await rows())[0][0], 'two.test');

    await call('set', 'three.test', 'notifications', 'allow');
    await until(async () => (await rows()).length === 2, 'third site');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(() => page.evaluate((title) => document.querySelector('#permissions .card-title').textContent === title, FR['settings.permissions.title']), 'French title');
    assert.deepEqual((await rows())[0], ['three.test', ...['ask', 'ask', 'ask', 'allow'].map((state) => FR[`lock.state.${state}`])]);
    assert.equal(await page.evaluate(() => document.getElementById('perm-clear').textContent), FR['settings.permissions.clear']);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#permissions [data-i18n]')].every((e) => !/^(settings|lock)\./.test(e.textContent))), true, 'no raw key');

    await page.locator('#perm-clear').click();
    assert.equal(await page.evaluate(() => document.getElementById('perm-clear').textContent), FR['settings.confirm']);
    assert.equal((await rows()).length, 2, 'the first click only asks for confirmation');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.getElementById('perm-clear').textContent), FR['settings.permissions.clear']);
    await page.locator('#perm-clear').click();
    await page.locator('h1').click();
    assert.equal(await page.evaluate(() => document.getElementById('perm-clear').textContent), FR['settings.permissions.clear'], 'a click elsewhere cancels');
    assert.equal((await rows()).length, 2);
    await page.locator('#perm-clear').click();
    await page.locator('#perm-clear').click();
    await until(async () => (await rows()).length === 0, 'cleared');
    assert.deepEqual(onDisk(), {});
    assert.equal(await empty(), FR['settings.permissions.empty']);
  } finally {
    await g.close();
  }
});

const withSite = (extra = {}) => twoHosts(() => '<title>Journey</title><body>journey</body>', extra);

test('permissions: the whole journey - ask, allow, reopen, lock, block from the panel, reset, restart, and a corrupted store', { timeout: 420000 }, async () => {
  const hosts = await withSite();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-journey-e2e-'));
  const file = path.join(dir, 'permissions.json');
  const url = `${hosts.resources}/`;
  const session = async (body) => {
    const g = await launchApp({ userDataDir: dir, language: 'en' });
    try {
      const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
      const open = async () => {
        await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
        const page = await g.page(url);
        await until(async () => (await tabs()).every((t) => !t.loading), 'tab loaded');
        return { page, id: (await tabs()).find((t) => t.active).id };
      };
      const lockState = () => g.ui.evaluate(() => document.getElementById('lock').dataset.state);
      const pick = async (id) => {
        await invokeIn(g, 'test_context_menu');
        await g.ui.locator('#lock').click();
        await until(async () => { const m = await invokeIn(g, 'test_context_menu'); return m && m.entries ? m : null; }, 'lock menu requested');
        return invokeIn(g, 'test_context_pick', { id });
      };
      await body({ g, tabs, open, lockState, pick });
    } finally {
      await g.close();
    }
  };
  try {
    await session(async ({ g, tabs, open, lockState, pick }) => {
      const site = () => g.ui.evaluate(() => window.guppy.permissions.site('localhost'));
      let tab = await open();
      assert.equal(await lockState(), 'default');
      assert.equal(await askAndAnswer(g, tab.page, 'camera', 'allow'), 'stream', 'first visit: asked, then allowed');
      await until(async () => (await lockState()) === 'custom', 'lock custom');

      await g.ui.evaluate((id) => window.guppy.tabs.close(id), tab.id);
      tab = await open();
      assert.equal(await tab.page.evaluate(PROBES.camera), 'stream', 'reopened tab: no question');
      assert.deepEqual(await pendingPrompts(g), []);

      assert.equal(await pick('perm:set:camera:block:localhost'), true);
      await until(async () => (await lockState()) === 'blocked', 'lock blocked');
      assert.equal(await tab.page.evaluate(PROBES.camera), DENIED.camera, 'the next request is refused');
      assert.deepEqual(await pendingPrompts(g), []);

      assert.equal(await pick('perm:reset:localhost'), true);
      await until(async () => (await lockState()) === 'default', 'lock default');
      assert.equal(await askAndAnswer(g, tab.page, 'camera', 'dismiss'), DENIED.camera, 'after Reset the question is back');
      assert.equal((await site()).camera, 'ask');

      assert.equal(await askAndAnswer(g, tab.page, 'microphone', 'allow'), 'stream');
      await pick('perm:set:notifications:block:localhost');
    });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { localhost: { microphone: 'allow', notifications: 'block' } });

    await session(async ({ g, open, lockState }) => {
      const tab = await open();
      await until(async () => (await lockState()) === 'blocked', 'lock restored after the restart');
      assert.equal(await tab.page.evaluate(PROBES.microphone), 'stream', 'allowed kind survives the restart');
      assert.equal(await tab.page.evaluate(PROBES.notifications), DENIED.notifications, 'blocked kind survives the restart');
      assert.deepEqual(await pendingPrompts(g), []);
    });

    fs.writeFileSync(file, '{"localhost": {"camera": "allo');
    await session(async ({ g, open, lockState }) => {
      const tab = await open();
      assert.equal(await lockState(), 'default', 'a corrupted store means the defaults');
      assert.deepEqual({ ...(await g.ui.evaluate(() => window.guppy.permissions.site('localhost'))) }, ASK);
      assert.deepEqual(await g.ui.evaluate(() => window.guppy.permissions.list()), []);
      assert.equal(await askAndAnswer(g, tab.page, 'camera', 'dismiss'), DENIED.camera, 'the application asks again');
      await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'allow'));
      await until(() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).localhost?.camera === 'allow'; } catch { return false; } }, 'store rewritten');
      assert.equal(await tab.page.evaluate(PROBES.camera), 'stream');
    });
  } finally {
    hosts.close();
  }
});

const withApp = async (body) => {
  const hosts = await withSite();
  const g = await launchApp({ language: 'en' });
  try {
    const errors = [];
    g.ui.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    const url = `${hosts.resources}/`;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    const page = await g.page(url);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
    await body({ g, page, url, errors });
  } finally {
    await g.close();
    hosts.close();
  }
};

test('permissions: two windows share the store', { timeout: 120000 }, async () => {
  await withApp(async ({ g, url }) => {
    const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
    const uiPage = async (id) => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn({ ui: page }, 'window_id').catch(() => null)) === id) return page;
      }
      return null;
    };
    const lockOf = (page) => page.evaluate(() => document.getElementById('lock').dataset.state);
    assert.equal(await invokeIn(g, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(() => uiPage(2), 'window 2 interface');
    await until(async () => (await tabs(second)).length === 1, 'window 2 tab');
    await second.evaluate((u) => window.guppy.tabs.create(u), url);
    await until(async () => (await tabs(second)).every((t) => !t.loading), 'window 2 site tab loaded');
    assert.equal(await lockOf(second), 'default');
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'block'));
    await until(async () => (await lockOf(second)) === 'blocked', 'the other window sees the setting in its lock');
    await second.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'allow'));
    await until(async () => (await lockOf(g.ui)) === 'custom', 'and the other way round');
    await second.evaluate(() => window.guppy.permissions.reset('localhost'));
    await until(async () => (await lockOf(g.ui)) === 'default' && (await lockOf(second)) === 'default', 'reset seen in both locks');
  });
});

test('permissions: a burst of 50 requests never blocks the interface or logs an error', { timeout: 150000 }, async () => {
  await withApp(async ({ g, page, errors }) => {
    const BURST = 50;
    const responsive = async () => { const start = Date.now(); await g.ui.evaluate(() => 1 + 1); return Date.now() - start; };
    const burst = (kind) => page.evaluate(([probe, n]) => Promise.all(Array.from({ length: n }, () => eval(probe))), [PROBES[kind], BURST]);
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'block'));
    assert.deepEqual(new Set(await burst('camera')), new Set([DENIED.camera]), '50 requests on a blocked site are all refused');
    assert.deepEqual(await pendingPrompts(g), []);
    assert.ok((await responsive()) < 2000, 'interface responsive after a blocked burst');
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'allow'));
    const granted = burst('camera');
    assert.ok((await responsive()) < 2000, 'interface responsive during an allowed burst');
    assert.deepEqual(new Set(await granted), new Set(['stream']), '50 requests on an allowed site all get their stream');
    assert.deepEqual(await pendingPrompts(g), []);
    assert.deepEqual(errors, [], 'no console error');
  });
});

test('permissions: a burst while asking keeps one prompt; guppy:// pages never ask', { timeout: 150000 }, async () => {
  await withApp(async ({ g, page }) => {
    const responsive = async () => { const start = Date.now(); await g.ui.evaluate(() => 1 + 1); return Date.now() - start; };
    const asking = page.evaluate(([probe, n]) => Promise.all(Array.from({ length: n }, () => eval(probe))), [PROBES.camera, 50]);
    const [only] = await until(async () => { const list = await pendingPrompts(g); return list.length ? list : null; }, 'one prompt for the burst');
    await sleep(1000);
    assert.equal((await pendingPrompts(g)).length, 1, 'one question per (tab, host, kind), however many requests');
    assert.ok((await responsive()) < 2000, 'interface responsive while a burst waits');
    await invokeIn(g, 'test_permission_answer', { id: only.id, answer: 'dismiss' });
    const [next] = await until(async () => { const list = await pendingPrompts(g); return list.length ? list : null; }, 'the next request of the burst asks');
    assert.notEqual(next.id, only.id);
    assert.equal((await pendingPrompts(g)).length, 1, 'still one question at a time');
    await invokeIn(g, 'test_permission_answer', { id: next.id, answer: 'block' });
    assert.deepEqual(new Set(await asking), new Set([DENIED.camera]), 'Block settles every request of the burst at once');
    assert.deepEqual(await pendingPrompts(g), []);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const internal = await until(async () => g.pages().filter((p) => p.url().startsWith('http://guppy.localhost/')).at(-1), 'internal page');
    assert.equal(await Promise.race([internal.evaluate(PROBES.camera).catch(() => 'error'), sleep(5000).then(() => 'waiting')]), 'NotAllowedError', 'a guppy:// page is refused without a question');
    assert.deepEqual(await pendingPrompts(g), []);
  });
});

const serveSite = async (title = 'Odd') => {
  const server = require('http').createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end(`<title>${title}</title><body>${title}</body>`); });
  await new Promise((resolve) => server.listen(0, resolve));
  return { port: server.address().port, close: () => server.close() };
};

test('permissions M182 review: odd hosts agree between the page, the lock, the panel, the overview and the request', { timeout: 420000 }, async () => {
  const site = await serveSite();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-m182-hosts-'));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const onDisk = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'permissions.json'), 'utf8')); } catch { return {}; } };
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const lockState = () => g.ui.evaluate(() => document.getElementById('lock').dataset.state);
    const openMenu = async () => {
      await invokeIn(g, 'test_context_menu');
      await g.ui.locator('#lock').click();
      return until(async () => { const m = await invokeIn(g, 'test_context_menu'); return m && m.entries ? m : null; }, 'lock menu requested');
    };
    const cases = [
      ['http://[::1]:PORT/', '[::1]'],
      ['http://LOCALHOST:PORT/', 'localhost'],
      ['http://localhost.:PORT/', 'localhost'],
      ['http://b\u00fccher.localhost:PORT/', 'xn--bcher-kva.localhost'],
      [`http://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.localhost:PORT/`, `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.localhost`],
    ];
    const seen = [];
    for (const [template, key] of cases) {
      const url = template.replace('PORT', site.port);
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      await until(async () => { const t = (await tabs()).find((x) => x.active); return t && !t.loading && /^http/.test(t.url) && t.title === 'Odd'; }, `loaded ${template}`, 30000);
      const page = g.pages().find((p) => p.url().startsWith('http') && !p.url().includes('tauri.localhost') && !p.url().includes('guppy.localhost'));
      const menu = await openMenu();
      const label = menu.entries[0].label;
      seen.push([template, label, await lockState()]);
      assert.equal(label, key, `panel header for ${template}`);
      assert.equal(await lockState(), 'default', template);
      const set = menu.entries.find((e) => e.type === 'submenu').items.find((i) => i.label === 'Block').id;
      assert.equal(await invokeIn(g, 'test_context_pick', { id: set }), true);
      await until(() => onDisk()[key]?.camera === 'block', `stored under ${key}`);
      await until(async () => (await lockState()) === 'blocked', `lock blocked for ${template}`);
      const p = g.pages().find((x) => x.url().startsWith('http') && !x.url().includes('tauri.localhost') && !x.url().includes('guppy.localhost'));
      assert.equal(await Promise.race([p.evaluate(PROBES.camera), sleep(5000).then(() => 'waiting')]), 'NotAllowedError', `blocked request for ${template}`);
      assert.deepEqual(await pendingPrompts(g), []);
      const list = await g.ui.evaluate(() => window.guppy.permissions.list());
      assert.ok(list.some((s) => s.host === key && s.camera === 'block'), 'overview has it');
      assert.equal(await invokeIn(g, 'test_context_pick', { id: `perm:reset:${key}` }), true);
      await until(() => !onDisk()[key], `reset ${key}`);
      await until(async () => (await lockState()) === 'default', 'lock default again');
      const active = (await tabs()).find((t) => t.active);
      await g.ui.evaluate((id) => window.guppy.tabs.close(id), active.id);
      await until(async () => (await tabs()).every((t) => t.id !== active.id), 'closed');
    }
    console.log('M182 seen', JSON.stringify(seen));
  } finally {
    await g.close();
    site.close();
  }
});

const askOpen = async (g, page, kind = 'camera') => {
  const probe = page.evaluate(PROBES[kind]).catch(() => 'gone');
  const dialog = await until(async () => {
    const found = g.pages().find((p) => p.url().includes('permission.html'));
    return found && (await found.evaluate(() => document.getElementById('question').textContent !== '').catch(() => false)) ? found : null;
  }, `${kind} prompt window`);
  return { probe, dialog };
};
const readDialog = (dialog) => dialog.evaluate(() => ({ text: document.getElementById('question').textContent, tab: document.getElementById('tab').textContent, title: document.title, buttons: [...document.querySelectorAll('button')].map((b) => b.textContent) }));

test('permissions M182 review: the language changed while a prompt is open translates the whole prompt', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page }) => {
    const { probe, dialog } = await askOpen(g, page);
    assert.equal((await readDialog(dialog)).text, 'localhost wants to use your camera');
    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await readDialog(dialog)).buttons[0] === FR['permission.block'], 'buttons translated');
    await sleep(500);
    assert.deepEqual(await readDialog(dialog), { text: FR['permission.camera'].replace('{host}', 'localhost'), tab: FR['permission.tab'].replace('{title}', 'Journey'), title: FR['permission.title'], buttons: [FR['permission.block'], FR['permission.allow']] });
    await dialog.evaluate(() => document.getElementById('block').click());
    assert.equal(await probe, DENIED.camera);
  });
});

test('permissions M182 review: the lock never shows the neutral state while a blocked site updates its tab', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page }) => {
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'block'));
    await until(async () => (await g.ui.evaluate(() => document.getElementById('lock').dataset.state)) === 'blocked', 'lock blocked');
    await g.ui.evaluate(() => {
      window.__states = [];
      new MutationObserver(() => window.__states.push(document.getElementById('lock').dataset.state)).observe(document.getElementById('lock'), { attributes: true, attributeFilter: ['data-state'] });
    });
    for (let i = 0; i < 12; i += 1) {
      await page.evaluate((n) => { document.title = `Update ${n}`; }, i);
      await sleep(120);
    }
    const states = await g.ui.evaluate(() => window.__states);
    assert.equal(states.includes('default'), false, `states seen: ${states.join(',')}`);
  });
});

test('permissions M182 review: choosing Block while a question is pending settles that question', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page }) => {
    const { probe, dialog } = await askOpen(g, page);
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'block'));
    const outcome = await Promise.race([probe, sleep(4000).then(() => 'still waiting')]);
    assert.equal(outcome, DENIED.camera, 'the pending request follows the new Block');
    assert.deepEqual(await pendingPrompts(g), []);
    await dialog.evaluate(() => document.getElementById('allow').click()).catch(() => {});
  });
});

const promptFit = (dialog) => dialog.evaluate(() => {
  const form = document.getElementById('form');
  const inside = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
  return { wide: form.scrollWidth, width: form.clientWidth, question: inside('question'), block: inside('block'), allow: inside('allow'), text: document.getElementById('question').textContent };
});

const promptFor = async (host, body) => {
  const site = await serveSite('Fit');
  const g = await launchApp({ language: 'en' });
  try {
    const url = `http://${host}:${site.port}/`;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).some((t) => t.active && t.title === 'Fit' && !t.loading), 'tab loaded', 30000);
    const page = g.pages().find((p) => p.url().startsWith(url));
    const { probe, dialog } = await askOpen(g, page);
    const fit = await promptFit(dialog);
    await body(g, dialog, fit);
    await dialog.evaluate(() => document.getElementById('block').click());
    assert.equal(await probe, DENIED.camera);
  } finally {
    await g.close();
    site.close();
  }
};

test('permissions M182 review: a prompt for a long host wraps it inside the window so that the whole host can be read', { timeout: 300000 }, async () => {
  await promptFor(`${'a'.repeat(30)}.${'b'.repeat(30)}.localhost`, async (g, dialog, fit) => {
    await g.screenshot('m182-prompt-long-host', dialog).catch(() => {});
    assert.ok(fit.wide <= fit.width, JSON.stringify(fit));
  });
});

test('permissions M182 review: a prompt for an IPv6 host names it and fits the window', { timeout: 300000 }, async () => {
  await promptFor('[::1]', async (g, dialog, fit) => {
    await g.screenshot('m182-prompt-ipv6', dialog).catch(() => {});
    assert.deepEqual({ ...fit }, { wide: fit.width, width: fit.width, question: true, block: true, allow: true, text: '[::1] wants to use your camera' });
  });
});

test('permissions M182 review: navigating to another host while a question is open refuses it and closes the window', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page, url }) => {
    const { probe, dialog } = await askOpen(g, page);
    const id = (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url.replace('localhost', '127.0.0.1')]);
    await until(async () => g.pages().filter((p) => p.url().includes('permission.html')).length === 0, 'prompt window closed');
    assert.ok([DENIED.camera, 'gone'].includes(await Promise.race([probe, sleep(5000).then(() => 'waiting')])));
    assert.deepEqual(await pendingPrompts(g), []);
    assert.equal((await g.ui.evaluate(() => window.guppy.permissions.site('localhost'))).camera, 'ask');
    void dialog;
  });
});

test('permissions M182 review: closing a window with an open question refuses it and leaves the other window usable', { timeout: 300000 }, async () => {
  await withApp(async ({ g, url }) => {
    const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
    const uiPage = async (id) => {
      for (const found of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn({ ui: found }, 'window_id').catch(() => null)) === id) return found;
      }
      return null;
    };
    assert.equal(await invokeIn(g, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(() => uiPage(2), 'window 2 interface');
    await until(async () => (await tabs(second)).length === 1, 'window 2 tab');
    await second.evaluate((u) => window.guppy.tabs.create(u), `${url}?second`);
    const page2 = await g.page(`${url}?second`);
    await until(async () => (await tabs(second)).every((t) => !t.loading), 'window 2 site tab loaded');
    const { probe, dialog } = await askOpen(g, page2);
    assert.equal((await pendingPrompts(g))[0].window, 2);
    await invokeIn(g, 'test_window', { action: 'close', window: 'win-2' });
    assert.ok([DENIED.camera, 'gone'].includes(await Promise.race([probe, sleep(8000).then(() => 'waiting')])), 'the question of the closed window is refused');
    assert.deepEqual(await pendingPrompts(g), []);
    await until(async () => g.pages().filter((p) => p.url().includes('permission.html')).length === 0, 'no prompt window left');
    void dialog;
    const page1 = g.pages().find((p) => p.url() === url);
    const again = await askOpen(g, page1);
    await again.dialog.evaluate(() => document.getElementById('allow').click());
    assert.equal(await again.probe, 'stream', 'window 1 still asks and answers');
  });
});

test('permissions M182 review: a file: page is refused without a question and the panel says so', { timeout: 300000 }, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-m182-file-')), 'page.html');
  fs.writeFileSync(file, '<title>File</title><body>file</body>');
  const g = await launchApp({ language: 'en' });
  try {
    const openMenu = async () => {
      await invokeIn(g, 'test_context_menu');
      await g.ui.locator('#lock').click();
      return until(async () => { const m = await invokeIn(g, 'test_context_menu'); return m && m.entries ? m : null; }, 'lock menu requested');
    };
    const results = [];
    for (const [name, url] of [['file', `file:///${file.replace(/\\/g, '/')}`]]) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).some((t) => t.active && !t.loading && t.url !== 'guppy://home'), `${name} tab`, 20000);
      const page = await until(() => g.pages().find((p) => (name === 'blank' ? p.url() === 'about:blank' : p.url().startsWith(name))), `${name} page (${g.pages().map((p) => p.url().slice(0, 30)).join(' | ')})`, 10000);
      const menu = await openMenu();
      const verdicts = {};
      for (const kind of ['notifications', 'geolocation']) verdicts[kind] = await Promise.race([page.evaluate(PROBES[kind]).catch((e) => 'error ' + e.message.slice(0, 40)), sleep(6000).then(() => 'waiting')]);
      results.push({ name, menu: menu.entries.map((e) => e.label), verdicts, pending: await pendingPrompts(g) });
      const open = (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
      await g.ui.evaluate((id) => window.guppy.tabs.close(id), open.id);
    }
    console.log('M182 nonweb', JSON.stringify(results));
    for (const r of results) {
      assert.deepEqual(r.menu, ['This page has no site permissions'], r.name);
      assert.deepEqual(r.pending, [], r.name);
      assert.ok(!Object.values(r.verdicts).includes('waiting'), r.name + JSON.stringify(r.verdicts));
    }
  } finally {
    await g.close();
  }
});

test('permissions M182 review: a blocked site is refused even when its first script asks at once, in a new tab or a popup', { timeout: 300000 }, async () => {
  const server = require('http').createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<title>pending</title><script>navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); document.title = "stream"; }, (e) => { document.title = e.name; });</script><body>early</body>');
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://localhost:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'block'));
    const verdicts = [];
    const titleOf = async (url) => {
      const page = await g.page(url).catch(() => null);
      if (!page) return 'no page';
      return until(async () => { const title = await page.title().catch(() => 'pending'); return title !== 'pending' && title; }, `title of ${url}`, 8000).catch(() => 'no answer');
    };
    for (let i = 0; i < 5; i += 1) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/tab${i}`);
      verdicts.push(await titleOf(`${base}/tab${i}`));
    }
    const opener = g.pages().find((p) => p.url() === `${base}/tab0`);
    for (let i = 0; i < 3; i += 1) {
      await opener.evaluate((u) => { window.open(u); }, `${base}/pop${i}`);
      verdicts.push(await titleOf(`${base}/pop${i}`));
    }
    console.log('M182 early', JSON.stringify(verdicts));
    assert.deepEqual(verdicts, Array(8).fill('NotAllowedError'));
    assert.deepEqual(await pendingPrompts(g), []);
  } finally {
    await g.close();
    server.close();
  }
});

test('permissions M182 review: a huge page title cannot push the question or the buttons out of the prompt window', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page }) => {
    await page.evaluate(() => { document.title = 'long title '.repeat(400); });
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active).title.length > 1000, 'long title reported');
    const { probe, dialog } = await askOpen(g, page);
    const fit = await dialog.evaluate(() => {
      const inside = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; };
      return { question: inside('question'), block: inside('block'), allow: inside('allow'), shown: document.getElementById('tab').textContent.length };
    });
    await g.screenshot('m182-prompt-huge-title', dialog).catch(() => {});
    await dialog.evaluate(() => document.getElementById('block').click());
    assert.equal(await probe, DENIED.camera);
    assert.deepEqual({ question: fit.question, block: fit.block, allow: fit.allow }, { question: true, block: true, allow: true }, JSON.stringify(fit));
  });
});

test('permissions M182 review: the overview keeps long, IPv6 and punycode hosts inside the page', { timeout: 300000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const long = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example`;
    for (const host of [long, 'http://[::1]:8080/', 'http://b\u00fccher.example/', 'plain.example']) await g.ui.evaluate((h) => window.guppy.permissions.set(h, 'camera', 'block'), host);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings#permissions'));
    const page = await until(() => g.page('guppy.localhost/settings').catch(() => null), 'settings page');
    await until(() => page.evaluate(() => document.querySelectorAll('#perm-body tr').length === 4), 'four rows');
    await g.screenshot('m182-overview-odd-hosts', page).catch(() => {});
    const layout = await page.evaluate(() => {
      const card = document.getElementById('permissions').getBoundingClientRect();
      const table = document.getElementById('perm-table').getBoundingClientRect();
      const reset = [...document.querySelectorAll('#perm-body button')].map((b) => { const r = b.getBoundingClientRect(); return r.right <= innerWidth && r.left >= card.left; });
      return { card: [card.left, card.right], table: [table.left, table.right], width: innerWidth, scroll: document.documentElement.scrollWidth, reset, hosts: [...document.querySelectorAll('#perm-body th')].map((th) => th.textContent) };
    });
    console.log('M182 overview', JSON.stringify(layout));
    assert.ok(layout.table[1] <= layout.card[1] + 1 && layout.scroll <= layout.width, JSON.stringify(layout));
    assert.deepEqual(layout.reset, [true, true, true, true]);
  } finally {
    await g.close();
  }
});

test('permissions M182 review: a blocked top-level site also blocks its framed host, whatever the framed host is set to', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>', {
    '/framed': (resources, page) => `<title>Framed</title><body><iframe id="f" allow="camera; microphone" src="${page}/"></iframe></body>`,
  });
  const g = await launchApp({ language: 'en' });
  try {
    const set = (host, kind, setting) => g.ui.evaluate(([h, k, v]) => window.guppy.permissions.set(h, k, v), [host, kind, setting]);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${hosts.resources}/framed`);
    const framed = await g.page(`${hosts.resources}/framed`);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
    const frame = await until(() => framed.frames().find((f) => f.url().startsWith(hosts.page)), 'cross-host iframe');
    await set('127.0.0.1', 'camera', 'allow');
    await set('localhost', 'camera', 'block');
    assert.equal(await Promise.race([frame.evaluate(PROBES.camera), sleep(5000).then(() => 'waiting')]), DENIED.camera, 'Block on the top-level site wins over Allow on the frame host');
    assert.deepEqual(await pendingPrompts(g), []);
    await set('localhost', 'camera', 'ask');
    await set('127.0.0.1', 'camera', 'block');
    const asking = frame.evaluate(PROBES.camera);
    const found = await until(async () => (await pendingPrompts(g)).find((p) => p.kind === 'camera'), 'the frame asks in the name of the top-level site');
    assert.equal(found.host, 'localhost');
    await invokeIn(g, 'test_permission_answer', { id: found.id, answer: 'dismiss' });
    assert.equal(await asking, DENIED.camera);
  } finally {
    await g.close();
    hosts.close();
  }
});

test('permissions M182 review: the same question in two windows opens two prompts and one answer settles both', { timeout: 300000 }, async () => {
  await withApp(async ({ g, page, url }) => {
    const tabs = (p) => p.evaluate(() => window.guppy.tabs.list());
    const uiPage = async (id) => {
      for (const found of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn({ ui: found }, 'window_id').catch(() => null)) === id) return found;
      }
      return null;
    };
    assert.equal(await invokeIn(g, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(() => uiPage(2), 'window 2 interface');
    await until(async () => (await tabs(second)).length === 1, 'window 2 tab');
    await second.evaluate((u) => window.guppy.tabs.create(u), `${url}?second`);
    const page2 = await g.page(`${url}?second`);
    await until(async () => (await tabs(second)).every((t) => !t.loading), 'window 2 site tab loaded');
    const one = page.evaluate(PROBES.camera).catch(() => 'gone');
    const two = page2.evaluate(PROBES.camera).catch(() => 'gone');
    await until(async () => (await pendingPrompts(g)).filter((p) => p.active).length === 2, 'one active prompt per window');
    await until(async () => g.pages().filter((p) => p.url().includes('permission.html')).length === 2, 'two prompt windows');
    const [first] = g.pages().filter((p) => p.url().includes('permission.html'));
    await first.evaluate(() => document.getElementById('allow').click());
    assert.equal(await one, 'stream');
    assert.equal(await two, 'stream');
    await until(async () => g.pages().filter((p) => p.url().includes('permission.html')).length === 0, 'both prompt windows closed');
    assert.deepEqual(await pendingPrompts(g), []);
    assert.equal((await g.ui.evaluate(() => window.guppy.permissions.site('localhost'))).camera, 'allow');
  });
});

test('permissions M182 review: the lock is drawn in its three states, readable and inside the address bar', { timeout: 300000 }, async () => {
  await withApp(async ({ g }) => {
    const bar = () => g.ui.evaluate(() => { const l = document.getElementById('lock').getBoundingClientRect(); const o = document.getElementById('omnibox').getBoundingClientRect(); const s = getComputedStyle(document.getElementById('lock')); return { lock: [l.left, l.top, l.width, l.height], omnibox: [o.left, o.top, o.width, o.height], color: s.color, opacity: s.opacity, visible: l.width > 0 && l.height > 0 }; });
    const shot = async (name) => { await sleep(600); await g.screenshot(name, g.ui).catch(() => {}); return bar(); };
    const seen = {};
    seen.default = await shot('m182-lock-default');
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'camera', 'allow'));
    await until(async () => (await g.ui.evaluate(() => document.getElementById('lock').dataset.state)) === 'custom', 'custom');
    seen.custom = await shot('m182-lock-custom');
    await g.ui.evaluate(() => window.guppy.permissions.set('localhost', 'microphone', 'block'));
    await until(async () => (await g.ui.evaluate(() => document.getElementById('lock').dataset.state)) === 'blocked', 'blocked');
    seen.blocked = await shot('m182-lock-blocked');
    console.log('M182 lock', JSON.stringify(seen));
    assert.ok(seen.default.visible && seen.custom.visible && seen.blocked.visible);
    assert.notEqual(seen.default.color + seen.default.opacity, seen.blocked.color + seen.blocked.opacity, 'the states look different');
    assert.notEqual(seen.custom.color + seen.custom.opacity, seen.blocked.color + seen.blocked.opacity, 'custom and blocked look different');
  });
});
