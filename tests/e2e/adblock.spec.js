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
    const listed = (await a.tabs()).filter((t) => [first.id, second.id].includes(t.id)).map((t) => [t.id, t.blocked]);
    assert.deepEqual(listed.sort(), [[first.id, 4], [second.id, 1]].sort());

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
