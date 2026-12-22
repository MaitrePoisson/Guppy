// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchApp } = require('../helpers/launch');
const fs = require('fs');
const os = require('os');
const path = require('path');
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

const PAGE = (resources) => `<title>Shop</title><body>shop
<img id="ad" src="${resources}/banner.png">
<img id="own" src="/own.png">
<script src="${resources}/ad.js"></script>
<script src="/own.js"></script></body>`;

test('adblock: a first page is already filtered, blocked requests never reach the server and are counted', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const count = (id) => g.ui.evaluate((tab) => window.__TAURI__.core.invoke('test_adblock', { id: tab }), id);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const tab = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading), 'page loaded');
    const web = await g.page(`${hosts.page}/`);

    await until(async () => (await count(tab.id)).count === 2, 'two requests counted');
    await sleep(500);
    assert.deepEqual(await count(tab.id), { count: 2, enabled: true, allowlist: [] });
    await until(async () => (await tabs()).find((t) => t.id === tab.id).blocked === 2, 'count published in the tab list');

    const badge = () => g.ui.evaluate(() => { const b = document.getElementById('blocked'); return { hidden: b.hidden, text: b.textContent, label: b.getAttribute('aria-label'), off: b.classList.contains('off'), width: b.getBoundingClientRect().width, omnibox: document.getElementById('omnibox').getBoundingClientRect().width }; });
    const live = await until(async () => { const b = await badge(); return b.text === '2' && b }, 'badge shows 2');
    assert.deepEqual([live.hidden, live.label, live.off], [false, '2 blocked', false]);
    await g.screenshot('adblock-badge');

    assert.deepEqual(hosts.received('resource'), [], 'the blocked host received nothing');
    assert.deepEqual(hosts.received('page').filter((p) => p !== '/favicon.ico').sort(), ['/', '/own.js', '/own.png']);
    const seen = await web.evaluate(`({ own: window.pageRan, ad: window.resourceRan, adImage: document.getElementById('ad').naturalWidth, ownImage: document.getElementById('own').naturalWidth })`);
    assert.deepEqual(seen, { own: 1, ad: undefined, adImage: 0, ownImage: 1 }, 'the page itself and its own resources load');

    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: tab.id, u: hosts.page + '/other' });
    const idle = await until(async () => { const b = await badge(); return b.text === '0' && b }, 'badge back to 0');
    assert.deepEqual([idle.hidden, idle.label, idle.off, idle.width], [false, '0 blocked', true, live.width], 'greyed at zero, same width');
    assert.equal(idle.omnibox, live.omnibox, 'the address bar does not move');
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: tab.id, u: 'guppy://home' });
    await until(async () => (await badge()).hidden, 'badge hidden on guppy:// pages');
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: tab.id, u: hosts.page + '/' });
    await until(async () => (await badge()).text === '2', 'badge back to 2 on a filtered page');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('adblock: the badge menu disables then re-enables the site, saved on disk, effective after a reload', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-adblock-menu-'));
  const g = await launchApp({ language: 'en', userDataDir: dir, env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).adblockAllowlist;
    const entries = (m) => m.entries.map((e) => (e.type === 'separator' ? '-' : e.id + (e.enabled ? '' : '!')));
    const labels = (m) => m.entries.filter((e) => e.type === 'item').map((e) => e.label);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const tab = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading && t.blocked === 2), 'page loaded and filtered');
    const open = async () => {
      await invoke('test_context_menu');
      await g.ui.locator('#blocked').click();
      const menu = await until(async () => { const m = await invoke('test_context_menu'); return m && m.entries ? m : null; }, 'badge menu requested');
      assert.equal(menu.tab, tab.id);
      return menu;
    };
    const reload = async () => {
      hosts.log.length = 0;
      await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'reload'), tab.id);
      await until(async () => { const t = await active(); return t.title === 'Shop' && !t.loading; }, 'reloaded');
      await sleep(500);
    };

    const first = await open();
    assert.deepEqual(entries(first), ['adblock:count!', '-', 'adblock:toggle:127.0.0.1']);
    assert.deepEqual(labels(first), ['Blocked on this page: 2', 'Disable on this site']);
    assert.equal(await invoke('test_context_pick', { id: 'adblock:toggle:127.0.0.1' }), true);
    await until(() => (stored() || []).includes('127.0.0.1'), 'host saved in settings.json');
    assert.deepEqual(stored(), ['127.0.0.1']);
    await reload();
    assert.equal((await invoke('test_adblock', { id: tab.id })).count, 0, 'nothing counted once the site is exempt');
    assert.deepEqual(hosts.received('resource').sort(), ['/ad.js', '/banner.png'], 'the server now receives the resources');

    const second = await open();
    assert.deepEqual(labels(second), ['Blocked on this page: 0', 'Enable on this site']);
    assert.equal(await invoke('test_context_pick', { id: 'adblock:toggle:127.0.0.1' }), true);
    await until(() => (stored() || []).length === 0, 'host removed from settings.json');
    await reload();
    await until(async () => (await invoke('test_adblock', { id: tab.id })).count === 2, 'filtered again');
    assert.deepEqual(hosts.received('resource'), [], 'the blocked host receives nothing again');
  } finally {
    await g.close();
    hosts.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('adblock: switched off in the settings nothing is blocked or counted and the badge is greyed', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const count = (id) => g.ui.evaluate((tab) => window.__TAURI__.core.invoke('test_adblock', { id: tab }), id);
    const off = () => g.ui.evaluate(() => document.getElementById('blocked').classList.contains('off'));
    await g.ui.evaluate(() => window.guppy.settings.set({ adblockEnabled: false }));
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const tab = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading), 'page loaded');
    await sleep(800);
    assert.deepEqual(await count(tab.id), { count: 0, enabled: false, allowlist: [] });
    assert.deepEqual(hosts.received('resource').sort(), ['/ad.js', '/banner.png'], 'the resources are received');
    await until(off, 'badge greyed while off');
    await g.ui.evaluate(() => window.guppy.settings.set({ adblockEnabled: true }));
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: tab.id, u: hosts.page + '/' });
    await until(async () => (await count(tab.id)).count === 2, 'filtered once on again');
    await until(async () => !(await off()), 'badge no longer greyed');
  } finally {
    await g.close();
    hosts.close();
  }
});
