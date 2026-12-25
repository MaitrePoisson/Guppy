// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchApp } = require('../helpers/launch');
const fs = require('fs');
const http = require('http');
const { execSync } = require('child_process');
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
    await until(async () => (await tabs()).find((t) => t.id === tab.id && t.title === 'Other' && !t.loading), 'second page loaded');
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

const RULES = '||localhost^$third-party\n||127.0.0.1^$third-party\n';
const ALL = (resources) => `<title>All</title><body>all
<img src="${resources}/banner.png"><img src="/own.png">
<script src="${resources}/ad.js"></script><script src="/own.js"></script>
<link rel="stylesheet" href="${resources}/ad.css"><link rel="stylesheet" href="/own.css">
<script>
function x(u) { var r = new XMLHttpRequest(); r.open('GET', u); r.onloadend = function () { (window.xhrs = window.xhrs || []).push(u.split('/').pop() + ':' + r.status); }; r.send(); }
x('/own.json'); x('${resources}/ad.json');
</script></body>`;
const ROUTES = {
  '/one': (resources) => `<title>One</title><body><img src="${resources}/banner.png"></body>`,
  '/frames': (resources) => `<title>Frames</title><body><iframe src="${resources}/frame"></iframe><iframe src="/frame"></iframe>
<iframe referrerpolicy="no-referrer" src="${resources}/frame2"></iframe></body>`,
  '/mirror': (resources, page) => `<title>Mirror</title><body><img src="${page}/banner.png"><img src="/own.png"></body>`,
};

async function adblockApp(extra = {}) {
  const hosts = await twoHosts(ALL, ROUTES);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: RULES }, ...extra });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const count = async (id) => (await g.ui.evaluate((tab) => window.__TAURI__.core.invoke('test_adblock', { id: tab }), id)).count;
  const open = async (url, title) => {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    return until(async () => (await tabs()).find((t) => t.title === title && !t.loading), 'page ' + title);
  };
  const go = (id, u) => g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id, u });
  return { hosts, g, tabs, count, open, go, close: async () => { await g.close(); hosts.close(); } };
}

test('adblock: image, script, stylesheet and XHR of the blocked host never reach the server, the others pass', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    const tab = await a.open(a.hosts.page + '/', 'All');
    await until(async () => (await a.count(tab.id)) === 4, 'four requests counted');
    await sleep(800);
    assert.equal(await a.count(tab.id), 4, 'exactly four, nothing more');
    assert.deepEqual(a.hosts.received('resource'), []);
    assert.deepEqual(a.hosts.received('page').filter((p) => p !== '/favicon.ico').sort(), ['/', '/own.css', '/own.js', '/own.json', '/own.png']);
    const web = await a.g.page(`${a.hosts.page}/`);
    assert.deepEqual(await web.evaluate('window.xhrs.filter((x) => x.startsWith("own"))'), ['own.json:200']);
    assert.equal(await web.evaluate('window.resourceRan'), undefined);
  } finally {
    await a.close();
  }
});

test('adblock: a page whose host is exempt is left alone', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    await a.g.ui.evaluate(() => window.guppy.settings.set({ adblockAllowlist: ['127.0.0.1'] }));
    const tab = await a.open(a.hosts.page + '/', 'All');
    await sleep(800);
    const state = await a.g.ui.evaluate((id) => window.__TAURI__.core.invoke('test_adblock', { id }), tab.id);
    assert.deepEqual([state.count, state.allowlist], [0, ['127.0.0.1']]);
    assert.deepEqual(a.hosts.received('resource').sort(), ['/ad.css', '/ad.js', '/ad.json', '/banner.png']);
  } finally {
    await a.close();
  }
});

test('adblock: each tab has its own exact counter, reset by a navigation but not by a fragment or pushState', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    const first = await a.open(a.hosts.page + '/', 'All');
    const second = await a.open(a.hosts.page + '/one', 'One');
    await until(async () => (await a.count(first.id)) === 4 && (await a.count(second.id)) === 1, 'one counter per tab');
    const listed = () => a.tabs().then((all) => all.filter((t) => [first.id, second.id].includes(t.id)).map((t) => [t.id, t.blocked]).sort());
    await until(async () => JSON.stringify(await listed()) === JSON.stringify([[first.id, 4], [second.id, 1]].sort()), 'the tab list publishes both counters');

    await a.go(first.id, a.hosts.page + '/#section');
    await until(async () => (await a.tabs()).find((t) => t.id === first.id).url.endsWith('#section'), 'fragment navigation done');
    await sleep(500);
    assert.equal(await a.count(first.id), 4, 'a fragment change keeps the count');
    const web = await a.g.page(`${a.hosts.page}/#section`);
    await web.evaluate("history.pushState({}, '', '/pushed')");
    await until(async () => (await a.tabs()).find((t) => t.id === first.id).url.endsWith('/pushed'), 'pushState seen');
    await sleep(500);
    assert.equal(await a.count(first.id), 4, 'pushState keeps the count');
    assert.equal(await a.count(second.id), 1, 'the other tab is untouched');

    await a.go(first.id, a.hosts.page + '/other');
    await until(async () => (await a.count(first.id)) === 0, 'reset by a navigation');
    assert.equal(await a.count(second.id), 1);
  } finally {
    await a.close();
  }
});

test('adblock: advertising iframes are filtered like the other requests (documented limit: no-referrer iframes)', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    const tab = await a.open(a.hosts.page + '/frames', 'Frames');
    await until(async () => (await a.hosts.received('page')).filter((p) => p === '/frame').length > 0 && (await a.count(tab.id)) >= 1, 'frames settled');
    await sleep(800);
    const resource = a.hosts.received('resource');
    assert.ok(!resource.includes('/frame'), 'the third-party iframe is blocked');
    assert.ok(a.hosts.received('page').includes('/frame'), 'the same-site iframe loads');
    assert.deepEqual(resource, ['/frame2'], 'limit: an iframe sent without a Referer is seen as a document and passes');
    assert.equal(await a.count(tab.id), 1);
  } finally {
    await a.close();
  }
});

test('adblock: localhost and 127.0.0.1 are filtered, a main document never is', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    const tab = await a.open(a.hosts.resources + '/mirror', 'Mirror');
    await until(async () => (await a.count(tab.id)) === 1, 'the 127.0.0.1 image counted from a localhost page');
    await sleep(500);
    assert.deepEqual(a.hosts.received('page'), [], 'nothing reached 127.0.0.1');
    assert.ok(a.hosts.received('resource').includes('/mirror'), 'the localhost document itself loaded');
    await a.go(tab.id, a.hosts.page + '/one');
    await until(async () => (await a.count(tab.id)) === 1 && (await a.tabs()).find((t) => t.id === tab.id).title === 'One', 'localhost image counted from a 127.0.0.1 page');
    assert.deepEqual(a.hosts.received('resource').filter((p) => p === '/banner.png'), []);
  } finally {
    await a.close();
  }
});

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

const MANY = (resources) => `<title>Many</title><body><script>
addEventListener('load', function () { window.loadMs = performance.now(); });
for (var i = 0; i < 200; i++) { var img = new Image(); img.src = '${resources}/p' + i + '.png'; document.body.appendChild(img); }
</script></body>`;

test('adblock: guppy:// pages and the interface window are never filtered', { timeout: 240000 }, async () => {
  const a = await adblockApp();
  try {
    const home = (await a.tabs()).find((t) => t.active);
    await a.g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await until(async () => (await a.tabs()).find((t) => t.url === 'guppy://settings' && !t.loading), 'settings page');
    await sleep(800);
    assert.deepEqual([await a.count(home.id), await a.count(settings.id)], [0, 0], 'no counter on guppy:// pages');
    assert.deepEqual((await a.tabs()).map((t) => t.blocked), [0, 0]);
    assert.equal(await a.g.ui.evaluate(() => document.getElementById('blocked').hidden), true, 'no badge on a guppy:// page');
    assert.equal(await a.g.ui.evaluate(() => document.querySelectorAll('#tabs .tab').length > 0 && !!window.guppy), true, 'the interface (served from a host the rules block) is alive');
  } finally {
    await a.close();
  }
});

test('adblock: 200 blocked images keep the interface responsive and the page loads within 3 times the unblocked time', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(MANY);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: RULES } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const count = async (id) => (await invokeIn(g.ui, 'test_adblock', { id })).count;
    const load = async (enabled) => {
      await g.ui.evaluate((v) => window.guppy.settings.set({ adblockEnabled: v }), enabled);
      hosts.log.length = 0;
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
      const tab = await until(async () => (await tabs()).find((t) => t.title === 'Many' && t.active && !t.loading), 'page loaded');
      const web = await g.page(`${hosts.page}/`);
      const ms = await until(() => web.evaluate('window.loadMs'), 'load event');
      return { tab, ms, web };
    };

    const open = await load(false);
    assert.equal(await count(open.tab.id), 0);
    await until(() => hosts.received('resource').length === 200, 'the 200 images fetched while unblocked');
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), open.tab.id);

    const slow = [];
    const probe = setInterval(() => { const t0 = Date.now(); g.ui.evaluate(() => 1).then(() => slow.push(Date.now() - t0)); }, 50);
    const blocked = await load(true);
    await until(async () => (await count(blocked.tab.id)) === 200, 'the 200 images counted');
    clearInterval(probe);
    assert.deepEqual(hosts.received('resource'), [], 'not one image reached the server');
    assert.ok(slow.length > 0 && Math.max(...slow) < 2000, 'the interface answered during the load: ' + Math.max(...slow) + ' ms');
    const badge = await until(async () => { const b = await g.ui.evaluate(() => document.getElementById('blocked').textContent); return b === '99+' && b; }, 'badge capped at 99+');
    assert.equal(badge, '99+');
    console.log(`MEASURE load unblocked ${Math.round(open.ms)} ms, blocked ${Math.round(blocked.ms)} ms`);
    assert.ok(blocked.ms < 3 * open.ms + 50, `blocked ${blocked.ms} ms against unblocked ${open.ms} ms`);
  } finally {
    await g.close();
    hosts.close();
  }
});

test('adblock: a tab put to sleep then woken is filtered again', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE, ROUTES);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: RULES, GUPPY_DISCARD_MS: '1500' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const count = async (id) => (await invokeIn(g.ui, 'test_adblock', { id })).count;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const shop = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading && t.blocked === 2), 'shop filtered');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/one');
    await until(async () => (await tabs()).find((t) => t.id === shop.id).discarded, 'the shop tab asleep');
    hosts.log.length = 0;
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), shop.id);
    await until(async () => { const t = (await tabs()).find((x) => x.id === shop.id); return t.active && !t.discarded && t.title === 'Shop' && !t.loading; }, 'the shop tab awake');
    await until(async () => (await count(shop.id)) === 2, 'filtered again after waking up');
    await sleep(500);
    assert.equal(await count(shop.id), 2);
    assert.deepEqual(hosts.received('resource'), [], 'the woken page still never reaches the blocked host');
    assert.ok(hosts.received('page').includes('/own.js'), 'its own resources load');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('adblock: a tab moved to a second window keeps its filter and counter; closing a tab mid-blocking raises no error', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(PAGE, { '/many': MANY });
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: RULES } });
  const errors = [];
  const watch = (page) => {
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  };
  try {
    watch(g.ui);
    const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
    const count = async (id) => (await invokeIn(g.ui, 'test_adblock', { id })).count;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const shop = await until(async () => (await tabs(g.ui)).find((t) => t.title === 'Shop' && !t.loading && t.blocked === 2), 'shop filtered');
    assert.equal(await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'second window interface');
    watch(second);
    await until(async () => { const t = (await tabs(second)).find((x) => x.active); return t && t.title && !t.loading; }, 'second window ready');

    await second.evaluate(([from, id]) => window.guppy.tabs.adopt(from, id), [1, shop.id]);
    await until(async () => (await tabs(second)).find((t) => t.id === shop.id && t.active), 'the tab moved');
    assert.equal(await count(shop.id), 2, 'the counter follows the tab');
    await until(async () => (await second.evaluate(() => document.getElementById('blocked').textContent)) === '2', 'badge of the new window shows 2');
    hosts.log.length = 0;
    await second.evaluate((id) => window.guppy.tabs.action(id, 'reload'), shop.id);
    await until(async () => (await tabs(second)).find((t) => t.id === shop.id && t.title === 'Shop' && !t.loading), 'reloaded in the second window');
    await until(async () => (await count(shop.id)) === 2, 'still filtered after the move');
    await sleep(500);
    assert.deepEqual(hosts.received('resource'), [], 'nothing reaches the blocked host from the second window');

    await second.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/many');
    const many = await until(async () => (await tabs(second)).find((t) => t.active && t.url.endsWith('/many')), 'the many-images tab');
    await until(async () => (await count(many.id)) > 0, 'blocking under way');
    await second.evaluate((id) => window.guppy.tabs.close(id), many.id);
    await until(async () => !(await tabs(second)).some((t) => t.id === many.id), 'the tab closed');
    await sleep(800);
    assert.equal(await count(many.id), 0, 'the counter of the closed tab is forgotten');
    assert.equal((await tabs(second)).find((t) => t.id === shop.id) !== undefined, true, 'the app still answers');
    assert.deepEqual(errors, []);
  } finally {
    await g.close();
    hosts.close();
  }
});

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function world() {
  const log = [];
  const urls = {};
  const redirect = (response, to) => { response.statusCode = 302; response.setHeader('location', to); response.end(); };
  const html = (response, body) => { response.setHeader('content-type', 'text/html'); response.end(body); };
  const routes = {
    page: {
      '/imgs': (r) => html(r, `<title>Imgs</title><body><img src="${urls.ads}/redir-clean.png"><img src="${urls.clean}/redir-ads.png"><img src="${urls.clean}/ok.png"><script src="${urls.clean}/redir-ads.js"></script><script src="${urls.clean}/ok.js"></script></body>`),
      '/links': (r) => html(r, `<title>Links</title><body><a id="l1" href="${urls.clean}/doc-redir">1</a><a id="l2" href="${urls.ads}/doc#top">2</a><a id="l3" href="${urls.ads}/doc">3</a><a id="l4" href="${urls.ads}/doc?q=1#top">4</a></body>`),
      '/ws': (r) => html(r, `<title>Ws</title><body><script>try { var w = new WebSocket('${urls.ads.replace('http', 'ws')}/sock'); w.onerror = function () { window.wsError = 1; }; } catch (e) { window.wsThrown = String(e); }</script></body>`),
      '/kinds': (r) => html(r, `<title>Kinds</title><body style="background:url(${urls.ads}/bg.png)">
<style>@font-face { font-family: ad; src: url(${urls.ads}/f.woff2); } p { font-family: ad; }</style><p>text</p>
<audio src="${urls.ads}/a.mp3" preload="auto"></audio><video src="${urls.ads}/v.mp4" poster="${urls.ads}/poster.png" preload="auto"></video>
<picture><source srcset="${urls.ads}/pic.png 1x"><img src="${urls.clean}/ok.png" srcset="${urls.ads}/set.png 1x"></picture>
<object data="${urls.ads}/o.png"></object><embed src="${urls.ads}/e.png">
<link rel="preload" as="image" href="${urls.ads}/pre.png"><link rel="prefetch" href="${urls.ads}/pf.js"><link rel="icon" href="${urls.ads}/ic.png">
<script>
navigator.sendBeacon('${urls.ads}/beacon', 'x');
try { new EventSource('${urls.ads}/events'); } catch (e) {}
fetch('${urls.ads}/f1', { mode: 'no-cors' }).catch(function () {});
fetch('${urls.ads}/f2', { mode: 'no-cors', keepalive: true }).catch(function () {});
var x = new XMLHttpRequest(); x.open('POST', '${urls.ads}/xp'); try { x.send('a'); } catch (e) {}
import('${urls.ads}/m.js').catch(function () {});
try { new Worker('${urls.ads}/w.js'); } catch (e) {}
document.write('<img src="${urls.ads}/dw.png">');
window.kindsDone = 1;
</script></body>`),
      '/stay': (r) => html(r, `<title>Stay</title><body><img src="${urls.ads}/s1.png"><img src="${urls.ads}/s2.png"><a id="dl" href="mailto:a@b.c">mail</a><a id="tel" href="tel:+33123">tel</a></body>`),
      '/frames': (r) => html(r, `<title>Frames</title><body><iframe src="${urls.clean}/frame-redir"></iframe></body>`),
      '/burst': (r) => html(r, `<title>Burst</title><body><script>
var n = 0;
(function tick() { for (var i = 0; i < 25 && n < 5000; i++, n++) { new Image().src = '${urls.ads}/b' + n + '.png'; } if (n < 5000) setTimeout(tick, 30); else window.burstDone = 1; })();
</script></body>`),
      '/mixed': (r) => html(r, `<title>Mixed</title><body><script>
var n = 0;
(function tick() { for (var i = 0; i < 20 && n < 2000; i++, n++) { new Image().src = '${urls.ads}/m' + n + '.png'; } if (n < 2000) setTimeout(tick, 20); else window.mixedDone = 1; })();
</script></body>`),
    },
    clean: {
      '/redir-ads.png': (r) => redirect(r, `${urls.ads}/x.png`),
      '/redir-ads.js': (r) => redirect(r, `${urls.ads}/x.js`),
      '/doc-redir': (r) => redirect(r, `${urls.ads}/doc`),
      '/frame-redir': (r) => redirect(r, `${urls.ads}/frame`),
      '/file.bin': (r) => { r.setHeader('content-type', 'application/octet-stream'); r.setHeader('content-disposition', 'attachment; filename="file.bin"'); r.end('data'); },
      '/ok.png': (r) => { r.setHeader('content-type', 'image/png'); r.end(PIXEL); },
      '/ok.js': (r) => { r.setHeader('content-type', 'application/javascript'); r.end('window.cleanRan = 1;'); },
    },
    ads: {
      '/redir-clean.png': (r) => redirect(r, `${urls.clean}/ok.png`),
      '/doc': (r) => html(r, '<title>AdsDoc</title><body>ads doc</body>'),
      '/frame': (r) => html(r, '<title>AdsFrame</title><body>ads frame</body>'),
      '/x.js': (r) => { r.setHeader('content-type', 'application/javascript'); r.end('window.adsRan = 1;'); },
    },
  };
  const servers = {};
  const start = (name, host) => new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      const path = request.url.split('?')[0];
      log.push({ name, path });
      response.setHeader('access-control-allow-origin', '*');
      const route = routes[name][path];
      if (route) return route(response);
      if (path.endsWith('.png')) { response.setHeader('content-type', 'image/png'); return response.end(PIXEL); }
      html(response, '<title>Other</title>');
    });
    server.on('upgrade', (request, socket) => { log.push({ name, path: request.url, upgrade: true }); socket.destroy(); });
    servers[name] = server;
    server.listen(0, host, () => { urls[name] = `http://${host === '127.0.0.1' ? '127.0.0.1' : host === '127.0.0.2' ? '127.0.0.2' : 'localhost'}:${server.address().port}`; resolve(); });
  });
  await Promise.all([start('page', '127.0.0.1'), start('clean', '127.0.0.2'), start('ads', '::')]);
  return {
    urls,
    log,
    got: (name) => log.filter((entry) => entry.name === name && !entry.path.endsWith('/favicon.ico')).map((entry) => entry.path),
    upgrades: () => log.filter((entry) => entry.upgrade),
    close: () => Object.values(servers).forEach((server) => server.closeAllConnections() || server.close()),
  };
}

async function worldApp(env = {}) {
  const w = await world();
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n', ...env } });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const count = async (id) => (await invokeIn(g.ui, 'test_adblock', { id })).count;
  const open = async (url, title) => {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    return until(async () => (await tabs()).find((t) => t.title === title && !t.loading), 'page ' + title);
  };
  return { w, g, tabs, count, open, close: async () => { await g.close(); w.close(); } };
}

test('adblock: a redirect of a subresource to a filtered host is blocked at the hop, a blocked first hop never redirects', { timeout: 240000 }, async () => {
  const a = await worldApp();
  try {
    const tab = await a.open(a.w.urls.page + '/imgs', 'Imgs');
    await sleep(1500);
    assert.deepEqual(a.w.got('ads'), [], 'the filtered host received nothing, neither directly nor through a redirect');
    assert.equal(a.w.got('clean').includes('/ok.png'), true, 'the clean host still serves its own image');
    assert.equal(await a.count(tab.id), 3, 'direct image + redirected image + redirected script');
  } finally {
    await a.close();
  }
});

test('adblock: a main document is never blocked, even through a link, a redirect or a fragment', { timeout: 240000 }, async () => {
  const a = await worldApp();
  try {
    const links = await a.open(a.w.urls.page + '/links', 'Links');
    for (const [id, what] of [['l3', 'a link to a filtered host'], ['l1', 'a link to a clean host that redirects to a filtered host'], ['l2', 'a link to a filtered host with a fragment'], ['l4', 'a link with a query and a fragment']]) {
      await a.g.ui.evaluate(({ tab, u }) => window.guppy.tabs.navigate(tab, u), { tab: links.id, u: a.w.urls.page + '/links' });
      await until(async () => (await a.tabs()).find((t) => t.id === links.id && t.title === 'Links' && !t.loading), 'links page for ' + what);
      const page = await a.g.page(`${a.w.urls.page}/links`);
      await page.evaluate((anchor) => document.getElementById(anchor).click(), id);
      const loaded = await until(async () => { const t = (await a.tabs()).find((x) => x.id === links.id); return !t.loading && t.url.startsWith(a.w.urls.ads) && t; }, 'navigation done: ' + what);
      assert.equal(loaded.title, 'AdsDoc', `${what}: the document must load, not a blocked page`);
    }
    assert.equal(await a.count(links.id), 0, 'no document request is counted');
  } finally {
    await a.close();
  }
});

test('adblock: an iframe reaching a filtered host through a redirect is blocked', { timeout: 240000 }, async () => {
  const a = await worldApp();
  try {
    const tab = await a.open(a.w.urls.page + '/frames', 'Frames');
    await sleep(1500);
    assert.equal(a.w.got('ads').includes('/frame'), false, 'the iframe content never came from the filtered host');
    assert.equal(await a.count(tab.id) >= 1, true);
  } finally {
    await a.close();
  }
});

test('adblock: every kind of subresource of a filtered host is stopped before the network', { timeout: 240000 }, async () => {
  const a = await worldApp();
  try {
    const tab = await a.open(a.w.urls.page + '/kinds', 'Kinds');
    const web = await a.g.page(`${a.w.urls.page}/kinds`);
    await until(() => web.evaluate('window.kindsDone'), 'the page ran', 20000);
    await sleep(3000);
    assert.deepEqual(a.w.got('ads'), [], 'nothing reached the filtered host');
    assert.ok(await a.count(tab.id) >= 12, 'many requests counted: ' + await a.count(tab.id));
  } finally {
    await a.close();
  }
});

test('adblock: a navigation cancelled by the browser (mailto:) does not reset the counter of the page that stays', { timeout: 240000 }, async () => {
  const external = path.join(os.tmpdir(), `guppy-adblock-external-${process.pid}.log`);
  const a = await worldApp({ GUPPY_E2E_EXTERNAL_FILE: external });
  try {
    const tab = await a.open(a.w.urls.page + '/stay', 'Stay');
    await until(async () => (await a.count(tab.id)) === 2, 'two counted');
    await until(async () => (await a.tabs()).find((t) => t.id === tab.id).blocked === 2, 'two published');
    const page = await a.g.page(`${a.w.urls.page}/stay`);
    await page.evaluate(() => document.getElementById('dl').click());
    await until(() => fs.existsSync(external), 'the external link was refused and recorded');
    await sleep(1500);
    const after = (await a.tabs()).find((t) => t.id === tab.id);
    assert.equal(await page.evaluate(() => document.title), 'Stay', 'the page itself did not change');
    assert.equal(await a.count(tab.id), 2, 'the page still shows the same two blocked requests');
    assert.equal(after.blocked, 2);
  } finally {
    await a.close();
    fs.rmSync(external, { force: true });
  }
});

test('adblock: documented limit, WebView2 raises no resource event for a WebSocket so it still connects', { timeout: 240000 }, async () => {
  const a = await worldApp();
  try {
    await a.open(a.w.urls.page + '/ws', 'Ws');
    await sleep(2000);
    assert.equal(a.w.upgrades().length, 1, 'WebView2 never offers WebSocket requests to the filter (limit written in the README); the engine itself blocks ws:// hosts, see adblock.rs tests');
  } finally {
    await a.close();
  }
});

test('adblock: 5000 blocked requests are counted exactly, published without a storm, without a leak or a frozen interface', { timeout: 300000 }, async () => {
  const a = await worldApp();
  try {
    await a.g.ui.evaluate(() => { window.stamps = []; window.guppy.tabs.onUpdate(() => window.stamps.push(Date.now())); });
    const memory = () => Number(execSync(`powershell -NoProfile -Command "(Get-Process -Id ${a.g.pid}).WorkingSet64"`).toString().trim());
    const before = memory();
    const slow = [];
    const probe = setInterval(() => { const t0 = Date.now(); a.g.ui.evaluate(() => 1).then(() => slow.push(Date.now() - t0)); }, 100);
    const tab = await a.open(a.w.urls.page + '/burst', 'Burst');
    const loadedAt = Date.now();
    const web = await a.g.page(`${a.w.urls.page}/burst`);
    await until(() => web.evaluate('window.burstDone'), 'the page issued its 5000 requests', 60000);
    const doneAt = Date.now();
    await until(async () => (await a.count(tab.id)) === 5000, '5000 counted', 60000);
    clearInterval(probe);
    await sleep(800);
    assert.equal(await a.count(tab.id), 5000, 'exactly 5000');
    assert.deepEqual(a.w.got('ads'), [], 'nothing reached the server');
    assert.equal((await a.tabs()).find((t) => t.id === tab.id).blocked, 5000, 'the last value was published');
    assert.equal(await a.g.ui.evaluate(() => document.getElementById('blocked').textContent), '99+');
    assert.equal(await invokeIn(a.g.ui, 'adblock_state').then((s) => s.blocked_total >= 5000), true);
    assert.ok(Math.max(...slow) < 2000, 'the interface answered during the burst: ' + Math.max(...slow));
    const stamps = (await a.g.ui.evaluate(() => window.stamps)).filter((at) => at > loadedAt + 300 && at < doneAt);
    const worst = Math.max(...stamps.map((at) => stamps.filter((s) => s >= at && s < at + 1000).length));
    console.log(`MEASURE burst: ${stamps.length} tab updates in ${doneAt - loadedAt - 300} ms, worst second ${worst}, memory +${Math.round((memory() - before) / 1048576)} MB`);
    assert.ok(worst <= 12, `no update storm during the burst (the badge is published at most 5 times per second, plus a few page events), saw ${worst}`);
    assert.ok(memory() - before < 150 * 1048576, 'no notable growth of the main process');
  } finally {
    await a.close();
  }
});

test('adblock: switching the setting and the exempt list during a load keeps every request either counted or received', { timeout: 300000 }, async () => {
  const a = await worldApp();
  try {
    const tab = await a.open(a.w.urls.page + '/mixed', 'Mixed');
    const web = await a.g.page(`${a.w.urls.page}/mixed`);
    const flips = [{ adblockEnabled: false }, { adblockEnabled: true }, { adblockAllowlist: ['127.0.0.1'] }, { adblockAllowlist: [] }, { adblockEnabled: false }, { adblockEnabled: true }];
    for (const patch of flips) {
      await a.g.ui.evaluate((p) => window.guppy.settings.set(p), patch);
      await sleep(150);
    }
    await until(() => web.evaluate('window.mixedDone'), 'the page issued its 2000 requests', 60000);
    await sleep(2500);
    const counted = await a.count(tab.id);
    const received = a.w.got('ads').length;
    assert.equal(counted + received, 2000, `each request is blocked (${counted}) or served (${received}), none lost or counted twice`);
    assert.ok(counted > 0 && received > 0, 'both states were exercised');
  } finally {
    await a.close();
  }
});

const secondWindow = async (g) => until(async () => {
  for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
    if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
  }
  return null;
}, 'the second window interface');

async function detached(a) {
  const tab = await a.open(a.w.urls.page + '/imgs', 'Imgs');
  await until(async () => (await a.count(tab.id)) === 3, 'three counted');
  await a.open(a.w.urls.page + '/links', 'Links');
  await a.g.ui.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [tab.id, 200, 150]);
  const second = await secondWindow(a.g);
  await until(async () => (await second.evaluate(() => window.guppy.tabs.list())).find((t) => t.id === tab.id && t.active && !t.loading), 'tab alive in the new window');
  return { tab, second };
}

test('adblock: a tab detached into a window keeps its counter, its badge and its filter', { timeout: 300000 }, async () => {
  const a = await worldApp();
  try {
    const { tab, second } = await detached(a);
    assert.equal(await a.count(tab.id), 3, 'the counter follows the detached tab');
    await until(async () => (await second.evaluate(() => document.getElementById('blocked').textContent)) === '3', 'the new window badge shows 3');
    a.w.log.length = 0;
    await second.evaluate((id) => window.guppy.tabs.action(id, 'reload'), tab.id);
    await until(async () => (await a.count(tab.id)) === 3 && a.w.got('clean').includes('/ok.png'), 'filtered again after a reload in the new window');
    assert.deepEqual(a.w.got('ads'), []);
  } finally {
    await a.close();
  }
});

test('adblock: closing a window forgets the counters of its tabs', { timeout: 300000 }, async () => {
  const a = await worldApp();
  try {
    const { tab } = await detached(a);
    await invokeIn(a.g.ui, 'test_window', { action: 'close', window: 'win-2' });
    await until(async () => !(await a.tabs()).some((t) => t.id === tab.id), 'the window and its tab are gone');
    await sleep(500);
    assert.equal(await a.count(tab.id), 0, 'the counter of a tab destroyed with its window is forgotten');
  } finally {
    await a.close();
  }
});

test('adblock: tabs opened, switched and closed in the middle of a 5000-request burst never hang the application', { timeout: 300000 }, async () => {
  const a = await worldApp();
  try {
    const burst = await a.open(a.w.urls.page + '/burst', 'Burst');
    const web = await a.g.page(`${a.w.urls.page}/burst`);
    const probe = [];
    const timer = setInterval(() => { const t0 = Date.now(); a.g.ui.evaluate(() => window.guppy.tabs.list()).then(() => probe.push(Date.now() - t0)); }, 100);
    for (let round = 0; round < 6; round++) {
      await a.g.ui.evaluate((u) => window.guppy.tabs.create(u), a.w.urls.page + '/imgs');
      const extra = await until(async () => (await a.tabs()).find((t) => t.title === 'Imgs' && t.active && !t.loading), 'extra tab ' + round);
      await a.g.ui.evaluate((id) => window.guppy.tabs.activate(id), burst.id);
      await a.g.ui.evaluate((id) => window.guppy.tabs.activate(id), extra.id);
      await a.g.ui.evaluate((id) => window.guppy.tabs.close(id), extra.id);
      await until(async () => !(await a.tabs()).some((t) => t.id === extra.id), 'extra tab closed ' + round);
    }
    await until(() => web.evaluate('window.burstDone'), 'the burst finished', 60000);
    await until(async () => (await a.count(burst.id)) === 5000, '5000 counted', 60000);
    clearInterval(timer);
    assert.ok(probe.length > 20 && Math.max(...probe) < 3000, 'the interface kept answering: ' + Math.max(...probe));
  } finally {
    await a.close();
  }
});

test('adblock: the badge menu agrees with an exemption declared for a parent domain', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(PAGE, ROUTES);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: RULES } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const subdomain = hosts.resources.replace('//localhost', '//www.localhost') + '/mirror';
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), subdomain);
    const tab = await until(async () => (await tabs()).find((t) => t.title === 'Mirror' && !t.loading), 'page on a subdomain of localhost');
    await until(async () => (await invokeIn(g.ui, 'test_adblock', { id: tab.id })).count === 1, 'the image is filtered');
    await g.ui.evaluate(() => window.guppy.settings.set({ adblockAllowlist: ['localhost'] }));
    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'reload'), tab.id);
    await until(async () => (await tabs()).find((t) => t.id === tab.id && t.title === 'Mirror' && !t.loading), 'reloaded');
    await sleep(800);
    assert.equal((await invokeIn(g.ui, 'test_adblock', { id: tab.id })).count, 0, 'the parent domain exemption applies to the subdomain');
    await invokeIn(g.ui, 'test_context_menu');
    await g.ui.locator('#blocked').click();
    const menu = await until(async () => { const m = await invokeIn(g.ui, 'test_context_menu'); return m && m.entries ? m : null; }, 'badge menu');
    const labels = menu.entries.filter((e) => e.type === 'item').map((e) => e.label);
    assert.equal(labels[1], 'Enable on this site', 'the menu offers to enable what is already exempt');
  } finally {
    await g.close();
    hosts.close();
  }
});
