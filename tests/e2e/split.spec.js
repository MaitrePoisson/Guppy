// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const body = (name) => `<!doctype html><title>${name}</title><body style="margin:0;background:#cde"><h1>${name}</h1><input id=t style="width:80%"><div style="height:3000px"></div><a id=l href="/c">to c</a></body>`;
const PAGES = { '/a': body('Pane A'), '/b': body('Pane B'), '/c': '<!doctype html><title>Pane C</title>c', '/c2': body('Pane D') };

async function start() {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGES[request.url.split(/[#?]/)[0]] ?? PAGES['/a']); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-split-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const byTitle = async (title) => (await tabs()).find((t) => t.title === title && !t.loading);
  const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/a`]);
  const a = await until(() => byTitle('Pane A'), 'page A');
  const second = await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${origin}/b`);
  const b = await until(() => byTitle('Pane B'), 'page B');
  assert.equal(b.id, second);
  await invoke('tabs_activate', { id: a.id });
  const page = (title) => until(async () => g.pages().find((p) => p.url().startsWith(origin)) && (await Promise.all(g.pages().filter((p) => p.url().startsWith(origin)).map(async (p) => [p, await p.title().catch(() => '')]))).find(([, t]) => t === title)?.[0], `page ${title}`);
  const stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { g, a, b, origin, invoke, tabs, page, stop, state: () => invoke('test_state') };
}

const shown = (state, id) => state.webviews.find((w) => w.label === `tab-${id}`)?.visible;

test('Ctrl+Shift+S shows two tabs side by side, a click makes a pane active, the second shortcut closes the view', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    assert.equal(await t.invoke('split_state'), null);
    assert.equal(shown(await t.state(), t.b.id), false, 'outside the view only the active tab is shown');

    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+shift+s' }), true);
    const view = await until(async () => { const v = await t.invoke('split_state'); return v && v.shown ? v : null; }, 'view open');
    assert.deepEqual([view.left, view.right, view.active, view.ratio], [t.a.id, t.b.id, t.a.id, 0.5]);
    const list = await t.tabs();
    assert.deepEqual(list.filter((x) => x.inSplit).map((x) => x.id), [t.a.id, t.b.id]);

    const left = await t.page('Pane A');
    const right = await t.page('Pane B');
    const width = (p) => p.evaluate(() => window.innerWidth);
    const state = await t.state();
    const page = Math.round(state.mainSize.width / state.scale);
    await until(async () => Math.abs((await width(left)) + (await width(right)) - (page - 6)) <= 2, 'widths add up to the page minus the bar').catch(async (e) => { throw new Error(`${e.message}: ${await width(left)} + ${await width(right)} vs ${page} ${JSON.stringify(state.webviews.filter((w) => w.label.startsWith('tab-')))} scale ${state.scale}`); });
    assert.ok(Math.abs((await width(left)) - (await width(right))) <= 2, 'even split');
    assert.ok(shown(await t.state(), t.a.id) && shown(await t.state(), t.b.id), 'both tabs are shown');
    await t.g.screenshot('split-open');

    const bounds = (await t.state()).webviews.filter((w) => w.label === `tab-${t.a.id}` || w.label === `tab-${t.b.id}`);
    const rightBounds = bounds.find((w) => w.label === `tab-${t.b.id}`);
    const physical = await t.invoke('test_click', { x: rightBounds.x / state.scale + 120, y: rightBounds.y / state.scale + 200 }).then(() => true, () => false);
    if (!physical) await t.invoke('test_focus', { label: `tab-${t.b.id}` });
    await until(async () => (await t.tabs()).find((x) => x.active).id === t.b.id, 'a click in the right pane makes it active');
    assert.equal(await t.g.ui.evaluate(() => document.getElementById('omnibox').value.includes(':')), true);
    assert.equal((await t.invoke('split_state')).active, t.b.id);
    await t.invoke('test_focus', { label: `tab-${t.a.id}` });
    await until(async () => (await t.tabs()).find((x) => x.active).id === t.a.id, 'and back to the left pane');
    assert.ok(rightBounds.x > 0);

    await left.evaluate(() => { window.scrollTo(0, 400); document.getElementById('t').value = 'typed in A'; });
    await t.invoke('test_focus', { label: `tab-${t.b.id}` });
    await until(async () => (await t.tabs()).find((x) => x.active).id === t.b.id, 'right active');
    const leftBack = (await t.tabs()).find((x) => x.id === t.a.id).canGoBack;
    const rightBack = (await t.tabs()).find((x) => x.id === t.b.id).canGoBack;
    await right.evaluate(() => document.getElementById('l').click());
    await until(async () => (await t.tabs()).find((x) => x.id === t.b.id).title === 'Pane C', 'right pane navigated');
    const after = await t.tabs();
    assert.equal(after.find((x) => x.id === t.a.id).title, 'Pane A', 'the left pane did not navigate');
    assert.equal(rightBack, false);
    assert.equal(after.find((x) => x.id === t.b.id).canGoBack, true);
    assert.equal(after.find((x) => x.id === t.a.id).canGoBack, leftBack, 'the left history did not change');
    assert.equal(await left.evaluate(() => [Math.round(window.scrollY), document.getElementById('t').value]).then((v) => v.join('|')), '400|typed in A');

    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+shift+s' }), true);
    await until(async () => (await t.invoke('split_state')) === null, 'view closed');
    const closed = await t.state();
    assert.equal(shown(closed, t.b.id), true, 'the active tab stays shown');
    assert.equal(shown(closed, t.a.id), false, 'the other one is hidden again');
    assert.equal((await t.tabs()).length, 2, 'no tab was closed');
    assert.equal((await t.tabs()).some((x) => x.inSplit), false);
    const full = closed.webviews.find((w) => w.label === `tab-${t.b.id}`);
    assert.ok(full.width > rightBounds.width * 1.8, 'the active tab fills the page again');
  } finally {
    await t.stop();
  }
});

test('the menu entry opens the view, split_open / split_close commands and a lone tab get a new tab', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    const entry = (await t.invoke('test_menu')).find((e) => e.id === 'splitView');
    assert.deepEqual([entry.label, entry.accel], ['Split View', 'Ctrl+Shift+S']);
    assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
    await until(async () => (await t.invoke('split_state'))?.shown, 'view opened by the menu');
    await t.invoke('split_close');
    assert.equal(await t.invoke('split_state'), null);
    await t.invoke('split_open', { tab: t.b.id });
    assert.equal((await t.invoke('split_state')).right, t.b.id);
    await assert.rejects(t.invoke('split_open', { tab: 9999 }), /Unknown tab/);
    await t.invoke('split_close');
    await t.invoke('tabs_close', { id: t.b.id });
    await until(async () => (await t.tabs()).length === 1, 'one tab left');
    await t.invoke('split_open');
    const view = await until(async () => { const v = await t.invoke('split_state'); return v?.shown ? v : null; }, 'a new tab on the right');
    assert.equal(view.left, t.a.id);
    assert.notEqual(view.right, t.a.id);
    assert.equal((await t.tabs()).length, 2);
  } finally {
    await t.stop();
  }
});
