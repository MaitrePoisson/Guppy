// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const PAGE = `<!doctype html><title>Flood</title><body>flood<script>
window.flood = async (n) => {
  for (let i = 0; i < n; i += 50) await Promise.all(Array.from({ length: Math.min(50, n - i) }, (_, k) => fetch('/f.json?' + (i + k)).then((r) => r.text())));
  for (let i = 0; i < n; i++) console.log('line ' + i);
};
window.noise = (n) => { for (let i = 0; i < n; i++) { fetch('/f.json?n' + i).catch(() => {}); console.log('noise ' + i); } };
</script>`;
const SUBS = 6;
const BODY = '{"ok":true}';

const serve = () => new Promise((resolve) => {
  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/f.json')) {
      server.hits += 1;
      response.setHeader('content-type', 'application/json');
      response.end(BODY);
    } else {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end(PAGE);
    }
  });
  server.hits = 0;
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const digits = (text) => Number(String(text).replace(/\D/g, ''));

test('inspector flood: 2 000 requests and 2 000 console lines keep the caps, the Budget exact, the page incremental, the sends grouped, and a closed inspector silent', { timeout: 300000 }, async () => {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = async () => (await invoke('test_devtools_stats', { window: 1 })).inspector;
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Flood' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url().startsWith(origin)), 'web page');

    const opened = Date.now();
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => typeof window.guppyDevtools === 'object')), 'inspector page');
    await panel.evaluate(() => {
      window.__adds = { net: 0, con: 0 };
      const watch = (id, cls, key) => new MutationObserver((list) => {
        for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains(cls)) window.__adds[key] += 1;
      }).observe(document.getElementById(id), { childList: true });
      watch('net-rows', 'net-row', 'net');
      watch('con-rows', 'con-row', 'con');
    });
    const base = server.hits;
    await web.evaluate(() => window.flood(2000));
    let seen;
    const done = await until(async () => {
      const s = (seen = await stats());
      return server.hits - base >= 2000 && s.requests >= 2000 && s.messages.includes('line 1999') && s.bytes > 0 && s;
    }, 'flood absorbed', 120000).catch((e) => { throw new Error(`${e.message} hits=${server.hits - base} requests=${seen?.requests} bytes=${seen?.bytes} last=${seen?.messages?.at(-1)} received=${seen?.received}`); });
    await sleep(1000);
    const s = await stats();

    assert.equal(server.hits - base, 2000);
    assert.ok(done.network <= 500 && s.network === 500, `network log capped at 500 (${s.network})`);
    assert.equal(s.console, 500, 'console log capped at 500');
    assert.equal(s.messages.at(-1), 'line 1999', 'the console keeps the most recent lines');
    assert.equal(s.requests, 2000, 'Budget request total counts every request, not only the 500 shown');
    assert.ok(s.bytes >= 2000 * BODY.length, `Budget bytes cover every body (${s.bytes})`);

    await panel.locator('#tab-budget').click();
    await until(async () => digits(await panel.locator('#b-requests').innerText()) === 2000, 'Budget card shows 2000');
    await panel.locator('#tab-network').click();
    await until(async () => (await panel.locator('.net-row').count()) === 500, 'the table holds 500 rows');
    await panel.locator('#tab-console').click();
    await until(async () => (await panel.locator('.con-row').count()) === 500, 'the console holds 500 rows');
    const adds = await panel.evaluate(() => window.__adds);
    assert.ok(adds.net >= 500 && adds.net <= 2100, `network rows are created once each, never rebuilt (${adds.net})`);
    assert.ok(adds.con >= 500 && adds.con <= 2100, `console rows are created once each, never rebuilt (${adds.con})`);

    const seconds = (Date.now() - opened) / 1000;
    for (const [kind, n] of Object.entries(s.sent)) assert.ok(n <= 5 * seconds + 3, `${kind}: ${n} sends in ${seconds.toFixed(1)} s`);
    assert.ok(s.received >= 2000, 'events were received');

    await invoke('test_devtools', { window: 1, open: false });
    await until(async () => (await stats()).subscriptions === 0, 'unsubscribed');
    await until(async () => !(await stats()).ramRunning, 'the RAM sampler stops with the inspector', 8000);
    const closed = await stats();
    await web.evaluate(() => window.noise(300));
    await sleep(1500);
    const later = await stats();
    assert.deepEqual([later.received, later.sent, later.ramSamples, later.subscriptions], [closed.received, closed.sent, closed.ramSamples, 0], 'no background work once closed');
    await g.screenshot('devtools-robustness-flood');
  } finally {
    await g.close();
    server.close();
  }
});

test('inspector lifecycle: guppy:// page, blank tab, sleeping tab, closed tab, closed window and two windows leave no orphan webview or subscription', { timeout: 300000 }, async () => {
  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const stats = async (window = 1) => (await invoke('test_devtools_stats', { window })).inspector;
    const inspect = (window, open) => invoke('test_devtools', { window, open });
    const state = () => invoke('test_state');
    const inspectorViews = async () => (await state()).webviews.filter((w) => /^devtools-\d+$/.test(w.label)).map((w) => w.label);
    const targets = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).filter((t) => t.url.includes('/devtools/devtools.html')).length;
    const settled = async (labels, count, label) => until(async () => JSON.stringify(await inspectorViews()) === JSON.stringify(labels) && (await targets()) === count, label);
    const alive = async () => assert.ok((await tabs()).length >= 1, 'the application still answers');

    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.id === first && t.title === 'Flood' && !t.loading), 'page loaded');

    assert.equal((await inspect(1, true)).refused, null);
    await settled(['devtools-1'], 1, 'inspector open');
    await until(async () => (await stats()).subscriptions === SUBS, 'one subscription');

    const home = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await inspect(1, true)).tab === home && (await inspect(1, true)).refused === 'internal', 'internal page refused');
    assert.equal((await stats()).subscriptions, 0, 'no subscription on a guppy:// page');
    await sleep(500);
    await alive();

    const blank = await g.ui.evaluate(() => window.guppy.tabs.create('about:blank'));
    await until(async () => (await tabs()).find((t) => t.id === blank && t.active), 'blank tab active');
    const onBlank = await until(async () => { const v = await inspect(1, true); return v.tab === blank && v; }, 'inspector follows the blank tab');
    assert.equal(await (async () => (await stats()).subscriptions)(), onBlank.refused ? 0 : SUBS, 'a blank tab is followed unless refused, never half-subscribed');
    await alive();

    const other = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${origin}/`);
    await until(async () => (await tabs()).find((t) => t.id === other && t.active && !t.loading), 'second page active');
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), blank);
    await until(async () => (await inspect(1, true)).tab === other, 'inspector on the second page');
    assert.equal((await stats()).subscriptions, SUBS);

    assert.equal(await invoke('test_sleep_tab', { id: first }), 1, 'the first page falls asleep');
    await until(async () => (await tabs()).find((t) => t.id === first)?.discarded, 'first page asleep');
    await invoke('tabs_activate', { id: first });
    await until(async () => (await inspect(1, true)).tab === first, 'inspector on the woken tab');
    await until(async () => { const v = await inspect(1, true); return (await stats()).subscriptions === (v.refused ? 0 : SUBS); }, 'subscription matches the verdict for a woken tab');
    await alive();
    await settled(['devtools-1'], 1, 'a single inspector after all the switches');

    await g.ui.evaluate((id) => window.guppy.tabs.close(id), first);
    await settled([], 0, 'closing the inspected tab shuts the inspector and leaves no orphan webview');
    assert.equal((await stats()).subscriptions, 0);

    await invoke('test_menu_pick', { id: 'newWindow', window: 1 });
    await until(async () => (await state()).windows.includes('win-2'), 'window 2');
    const ui2 = await until(async () => { for (const p of g.pages().filter((x) => x.url().includes('tauri.localhost'))) { if ((await p.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === 2) return p; } return null; }, 'window 2 interface');
    const active2 = (await until(async () => (await ui2.evaluate(() => window.guppy.tabs.list())).find((t) => t.active && !t.loading), 'window 2 tab')).id;
    await ui2.evaluate(([i, u]) => window.__TAURI__.core.invoke('nav_go', { id: i, input: u }), [active2, `${origin}/`]);
    await until(async () => (await ui2.evaluate(() => window.guppy.tabs.list())).find((t) => t.id === active2 && t.url.startsWith(origin) && !t.loading), 'window 2 page loaded');
    await invoke('tabs_activate', { id: other });
    await inspect(1, true);
    await inspect(2, true);
    await settled(['devtools-1', 'devtools-2'], 2, 'two inspectors');
    let seen = [];
    await until(async () => { seen = [await stats(1), await stats(2)]; return seen[0].subscriptions === SUBS && seen[1].subscriptions === SUBS; }, 'each window follows its own tab').catch((e) => { throw new Error(`${e.message} ${JSON.stringify(seen.map((v) => [v.subscriptions, v.received]))} ${JSON.stringify([...new Set(g.pages().map((p) => p.url()))])}`); });
    for (const p of g.pages().filter((x) => x.url() === `${origin}/`)) await p.evaluate(() => window.noise(400)).catch(() => {});
    await invoke('test_close_window', { label: 'win-2' });
    await until(async () => !(await state()).windows.includes('win-2'), 'window 2 closed during inspection');
    await settled(['devtools-1'], 1, 'only the inspector of window 1 is left');
    assert.equal((await stats(1)).subscriptions, SUBS, 'window 1 keeps its subscription');
    await alive();

    await inspect(1, false);
    await settled([], 0, 'nothing left at the end');
    assert.equal((await stats(1)).subscriptions, 0);

    await Promise.all(Array.from({ length: 10 }, () => invoke('test_shortcut', { chord: 'f12', window: 1 })));
    await sleep(1500);
    const views = await inspectorViews();
    assert.ok(views.length <= 1, `a burst of F12 never leaves two inspectors: ${views}`);
    if (views.length) await until(async () => (await stats()).subscriptions === SUBS && (await targets()) === 1, 'an open inspector after a burst is complete');
    else assert.equal((await stats()).subscriptions, 0, 'a closed inspector after a burst holds no subscription');
    assert.equal((await targets()) , views.length, 'no hidden inspector page survives the burst');
  } finally {
    await g.close();
    server.close();
  }
});
