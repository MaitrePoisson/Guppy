// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const WEIGHTS = { light: 0, medium: 300000, heavy: 1200000 };

async function serve() {
  const server = http.createServer((request, response) => {
    const name = request.url.slice(1);
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${name}</title><h1>${name}</h1><script>window.heavy = new Array(${WEIGHTS[name] || 0}).fill('x'.repeat(40)).map((s, i) => s + i);</script>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

test('dashboard.memory reads the real memory of each tab, heaviest first, and refuses web pages', { timeout: 180000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    for (const name of Object.keys(WEIGHTS)) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url(name));
      await until(async () => (await tabs()).find((t) => t.url === url(name))?.title === `Page ${name}`, `page ${name}`);
    }
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url('light'));
    const home = await g.page('guppy.localhost/home');
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.dashboard.memory);
    const read = () => home.evaluate(() => window.guppyInternal.dashboard.memory());
    const report = await until(async () => {
      const r = await read();
      return r.tabs.filter((t) => t.url.startsWith('http') && t.bytes > 0).length >= 3 && r;
    }, 'every web tab has a renderer', 30000);

    assert.deepEqual(Object.keys(report).sort(), ['approximate', 'tabs', 'total']);
    assert.equal(report.tabs.length, (await tabs()).length);
    for (const t of report.tabs) assert.deepEqual(Object.keys(t).sort(), ['active', 'approx', 'bytes', 'discarded', 'id', 'title', 'url']);
    const bytes = report.tabs.map((t) => t.bytes);
    assert.deepEqual(bytes, [...bytes].sort((a, b) => b - a), 'heaviest first');
    assert.ok(report.total >= bytes.reduce((a, b) => a + b, 0), 'the total covers every tab');
    const by = (name) => report.tabs.filter((t) => t.url === url(name));
    assert.equal(by('light').length, 2);
    assert.ok(by('heavy')[0].bytes > by('light')[0].bytes, 'a heavy page weighs more than a light one');
    assert.ok(by('heavy')[0].bytes > 20 * 1048576, `heavy page ~${by('heavy')[0].bytes} bytes`);
    assert.equal(report.tabs.filter((t) => t.active).length, 1);
    assert.equal(report.approximate, report.tabs.some((t) => t.approx && t.bytes > 0));

    const web = await g.page(`127.0.0.1:${server.address().port}/medium`);
    const refused = await web.evaluate(() => window.__TAURI_INTERNALS__.invoke('dashboard_memory').then(() => 'allowed', (e) => String(e)));
    assert.match(refused, /dashboard_memory not allowed on window/);
  } finally {
    await g.close();
    server.close();
  }
});

test('dashboard.sleepAll puts the background tabs to sleep, spares the active one, and the memory follows', { timeout: 180000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    const homeId = (await tabs()).find((t) => t.active).id;
    for (const name of ['medium', 'heavy']) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url(name));
      await until(async () => (await tabs()).find((t) => t.url === url(name) && !t.loading)?.title === `Page ${name}`, `page ${name}`);
    }
    const home = await g.page('guppy.localhost/home');
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.dashboard.sleepAll);
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), homeId);
    await until(async () => (await tabs()).find((t) => t.id === homeId)?.active, 'home active');
    const memory = () => home.evaluate(() => window.guppyInternal.dashboard.memory());
    const before = await until(async () => {
      const r = await memory();
      return r.tabs.filter((t) => t.url.startsWith('http') && t.bytes > 0).length === 2 && r;
    }, 'both web tabs have a renderer', 30000);

    const web = await g.page(`127.0.0.1:${server.address().port}/medium`);
    const refused = await web.evaluate(() => window.__TAURI_INTERNALS__.invoke('dashboard_sleep_all').then(() => 'allowed', (e) => String(e)));
    assert.match(refused, /dashboard_sleep_all not allowed on window/);
    assert.equal(await home.evaluate(() => window.guppyInternal.dashboard.sleepAll()), 2);
    const after = await tabs();
    assert.equal(after.filter((t) => t.discarded).length, 2);
    assert.equal(after.find((t) => t.id === homeId).discarded, false);
    assert.equal(after.find((t) => t.id === homeId).active, true);
    assert.equal(await home.evaluate(() => window.guppyInternal.dashboard.sleepAll()), 0);

    const slept = await until(async () => {
      const r = await memory();
      return r.tabs.filter((t) => t.discarded).every((t) => t.bytes === 0) && r;
    }, 'sleeping tabs weigh nothing');
    assert.equal(slept.tabs.filter((t) => t.discarded).length, 2);
    assert.ok(slept.total < before.total, `total ${before.total} -> ${slept.total}`);

  } finally {
    await g.close();
    server.close();
  }
});

const SHOP = (resources) => `<title>Shop</title><body>shop<img src="${resources}/banner.png"><script src="${resources}/ad.js"></script></body>`;
const RULES = { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' };
const UNITS = { B: 1, KB: 1024, MB: 1048576, GB: 1073741824 };
const parseSize = (text) => {
  const m = /([\d.,]+)\s*(B|KB|MB|GB)/.exec(text);
  return m ? parseFloat(m[1].replace(/,/g, '')) * UNITS[m[2]] : NaN;
};

async function openHome(g, tabs) {
  const homeId = (await until(async () => (await tabs()).find((t) => t.title === 'Home'), 'home listed')).id;
  await g.ui.evaluate((id) => window.guppy.tabs.activate(id), homeId);
  await until(async () => (await tabs()).find((t) => t.id === homeId)?.active, 'home active');
  const home = await g.page('guppy.localhost/home');
  await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.dashboard && window.guppyInternal.notes);
  return { home, homeId, text: (selector) => home.evaluate((sel) => document.querySelector(sel).textContent.trim(), selector) };
}

test('home: three blocks with real values, the blocker follows live, the total and the note survive a restart', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(SHOP);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dashboard-'));
  let g = await launchApp({ language: 'en', userDataDir: dir, env: RULES });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    const shop = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading), 'shop loaded');
    const { home, text } = await openHome(g, tabs);

    await until(async () => (await text('#blk-count')) === '2', 'two trackers shown');
    assert.match(await text('#blk-bytes'), /^≈ [\d.,]+ (B|KB|MB)$/);
    await until(async () => parseSize(await text('#mem-total')) > 0, 'memory total shown');
    await until(() => home.evaluate((n) => document.querySelectorAll('#mem-list li').length === n, 2), 'one row per tab');
    assert.equal(await home.evaluate(() => document.getElementById('note').disabled), false, 'the note is editable once loaded');
    assert.equal(await home.evaluate(() => document.querySelectorAll('#mem-list li[aria-current]').length), 1);
    await g.screenshot('m337-home-cards', home);

    await home.evaluate(() => { window.sameDocument = 1; });
    await g.ui.evaluate(({ id, u }) => window.guppy.tabs.navigate(id, u), { id: shop.id, u: `${hosts.page}/?again` });
    await until(async () => (await text('#blk-count')) === '4', 'the counter grows without reloading the home', 12000);
    assert.equal(await home.evaluate(() => window.sameDocument), 1);

    const style = () => home.evaluate(() => ['scope-total', 'scope-session'].map((id) => { const b = document.getElementById(id); return [b.getAttribute('aria-pressed'), getComputedStyle(b).backgroundColor]; }));
    const [total, session] = await style();
    assert.deepEqual([total[0], session[0]], ['true', 'false']);
    assert.notEqual(total[1], session[1], 'the chosen period looks chosen');
    await home.evaluate(() => document.getElementById('panel-blocker').showPopover());
    await home.click('#scope-session');
    assert.equal(await text('#blk-count'), '4');
    assert.deepEqual((await style()).map((x) => x[0]), ['false', 'true']);
    await home.evaluate(() => document.getElementById('panel-blocker').showPopover());
    await home.click('#scope-total');

    await home.evaluate(() => document.getElementById('panel-notes').showPopover());
    await home.fill('#note', 'Buy fish food, caf\u00e9 \u2615');
    await until(async () => (await text('#note-state')) === 'Saved', 'note saved');
    assert.deepEqual((await home.evaluate(() => window.guppyInternal.dashboard.blocker())).total.blocked, 4);
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), shop.id);
    await until(async () => (await tabs()).length === 1, 'shop closed');
    await g.close();

    g = await launchApp({ language: 'en', userDataDir: dir, env: RULES });
    const again = await openHome(g, () => g.ui.evaluate(() => window.guppy.tabs.list()));
    await until(async () => (await again.text('#blk-count')) === '4', 'the total survived the restart');
    await again.home.evaluate(() => document.getElementById('panel-blocker').showPopover());
    await again.home.click('#scope-session');
    assert.equal(await again.text('#blk-count'), '0', 'a new session starts at zero');
    const tabsAgain = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), hosts.page + '/');
    await until(async () => (await tabsAgain()).find((t) => t.title === 'Shop' && !t.loading), 'shop loaded again');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), again.homeId);
    await until(async () => (await again.text('#blk-count')) === '2', 'the session counts the new blocks');
    await again.home.evaluate(() => document.getElementById('panel-blocker').showPopover());
    await again.home.click('#scope-total');
    await until(async () => (await again.text('#blk-count')) === '6', 'the total grows from the saved 4 to 6');
    await until(() => again.home.evaluate(() => document.getElementById('note').value === 'Buy fish food, caf\u00e9 \u2615'), 'the note was found again');
  } finally {
    await g.close();
    hosts.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('home: "Sleep all tabs" sleeps the background tabs, keeps the active one and the shown memory goes down', { timeout: 240000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    for (const name of ['medium', 'heavy']) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url(name));
      await until(async () => (await tabs()).find((t) => t.url === url(name) && !t.loading)?.title === `Page ${name}`, `page ${name}`);
    }
    const { home, homeId, text } = await openHome(g, tabs);
    const before = await until(async () => {
      const n = parseSize(await text('#mem-total'));
      const rows = await home.evaluate(() => [...document.querySelectorAll('#mem-list li .n')].map((e) => e.textContent));
      return rows.length === 3 && rows.every((r) => parseSize(r) > 0) && n > 20 * 1048576 && n;
    }, 'three rows with a size', 30000);
    await g.screenshot('m337-home-memory-before', home);

    await home.evaluate(() => document.getElementById('panel-memory').showPopover());
    await home.click('#sleep-all');
    await until(async () => (await text('#sleep-status')) === '2 tabs asleep', 'two tabs put to sleep');
    const after = await tabs();
    assert.equal(after.filter((t) => t.discarded).length, 2);
    assert.deepEqual(after.filter((t) => !t.discarded).map((t) => [t.id, t.active]), [[homeId, true]]);
    await until(async () => parseSize(await text('#mem-total')) < before, 'the shown total went down', 15000);
    const rows = await home.evaluate(() => [...document.querySelectorAll('#mem-list li')].map((li) => [li.querySelector('.n').textContent, li.hasAttribute('aria-current')]));
    assert.equal(rows.filter(([n]) => n === 'asleep').length, 2);
    assert.equal(rows.filter(([, current]) => current).length, 1);
    assert.equal(await home.evaluate(() => document.getElementById('sleep-all').disabled), false);
    await g.screenshot('m337-home-memory-after', home);
    await g.ui.evaluate(() => window.__TAURI__.core.invoke('settings_set', { patch: { language: 'fr' } }));
    await until(async () => (await text('#sleep-status')) === '2 onglets en veille', 'the status follows the language');
  } finally {
    await g.close();
    server.close();
  }
});

test('home: nothing leaves the machine, web pages cannot reach the dashboard or the notes', { timeout: 240000 }, async () => {
  const server = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const url = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url('light'));
    await until(async () => (await tabs()).find((t) => t.url === url('light') && !t.loading), 'page loaded');
    const { home, text } = await openHome(g, tabs);

    const requests = [];
    const onRequest = (r) => requests.push(r.url());
    home.on('request', onRequest);
    await home.reload();
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.notes);
    await until(async () => parseSize(await text('#mem-total')) > 0, 'memory total shown');
    await home.evaluate(() => document.getElementById('panel-notes').showPopover());
    await home.fill('#note', 'private');
    await home.evaluate(() => document.getElementById('panel-blocker').showPopover());
    await home.click('#scope-session');
    await home.evaluate(() => document.getElementById('panel-memory').showPopover());
    await home.click('#sleep-all');
    const polls = () => requests.filter((u) => /ipc\.localhost\/dashboard_blocker/.test(u)).length;
    await until(async () => polls() >= 2, 'the page refreshed itself more than once', 12000);
    home.off('request', onRequest);
    const entries = await home.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
    const outside = [...requests, ...entries].filter((u) => !/^data:/.test(u) && !/^https?:\/\/(guppy|ipc)\.localhost(:\d+)?\//.test(u));
    assert.deepEqual(outside, [], 'no request leaves guppy.localhost');
    assert.ok(requests.some((u) => u.includes('guppy.localhost/home')), 'the listener saw the home reload');

    const web2 = (await tabs()).find((t) => t.url === url('light'));
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), web2.id);
    const web = await g.page(`127.0.0.1:${server.address().port}/light`);
    for (const [command, args] of [['notes_get', {}], ['notes_set', { text: 'x' }], ['dashboard_blocker', {}]]) {
      const refused = await web.evaluate(({ c, a }) => window.__TAURI_INTERNALS__.invoke(c, a).then(() => 'allowed', (e) => String(e)), { c: command, a: args });
      assert.match(refused, new RegExp(`${command} not allowed on window`), command);
    }

  } finally {
    await g.close();
    server.close();
  }
});
