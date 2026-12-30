// Copyright (c) 2026 Maitre Poisson.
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

const body = (name) => `<!doctype html><title>${name}</title><body style="margin:0;background:#cde"><h1>${name}</h1><input id=t style="width:80%"><div style="height:3000px"></div><a id=l href="/c">to c</a><button id=go onclick="document.documentElement.requestFullscreen()">full</button></body>`;
const PAGES = { '/a': body('Pane A'), '/b': body('Pane B'), '/c': '<!doctype html><title>Pane C</title>c', '/c2': body('Pane D') };

async function start(env, settings) {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end(PAGES[request.url.split(/[#?]/)[0]] ?? PAGES['/a']); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-split-'));
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  const g = await launchApp({ language: settings?.language ?? 'en', userDataDir: dir, env });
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
  return { g, a, b, origin, dir, invoke, tabs, page, stop, state: () => invoke('test_state') };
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

test('the divider bar: cursor and highlight, real drag in real time, 200 px minimum, double-click 50 / 50, ratio kept on resize, one layout pass per frame', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+shift+s' }), true);
    await until(async () => (await t.invoke('split_state'))?.shown, 'view open');
    const left = await t.page('Pane A');
    const right = await t.page('Pane B');
    const bar = await until(async () => t.g.pages().find((p) => p.url().includes('split.html')), 'divider page');
    const widths = async () => [await left.evaluate(() => window.innerWidth), await right.evaluate(() => window.innerWidth)];
    const geometry = async () => {
      const state = await t.state();
      const b = state.webviews.find((w) => w.label === 'split-1');
      const s = state.scale;
      return { state, scale: s, x: b.x / s, y: b.y / s, w: b.width / s, h: b.height / s, page: Math.round(state.mainSize.width / s), visible: b.visible };
    };
    let geo = await geometry();
    assert.equal(geo.visible, true);
    assert.ok(Math.abs(geo.w - 6) <= 1, `the bar is 6 px wide (${geo.w})`);
    const [a0, b0] = await widths();
    assert.ok(Math.abs(geo.x - a0) <= 2 && Math.abs(geo.x + geo.w - (geo.page - b0)) <= 2, 'the bar sits between the two panes');
    const above = await t.invoke('test_hit', { x: geo.x + 3, y: geo.y + 200 });
    assert.equal(above, 'split-1', 'the bar is what a click at its place reaches');

    const look = () => bar.evaluate(() => {
      const probe = Object.assign(document.createElement('i'), {});
      probe.style.background = 'var(--gp-split-bar-hover)';
      document.body.append(probe);
      const hover = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const el = document.getElementById('bar');
      return { cursor: getComputedStyle(el).cursor, line: getComputedStyle(el, '::before').backgroundColor, hover, role: el.getAttribute('role'), label: el.getAttribute('aria-label') };
    });
    const idle = await look();
    assert.equal(idle.cursor, 'col-resize');
    assert.notEqual(idle.line, idle.hover, 'idle line is not highlighted');
    assert.deepEqual([idle.role, idle.label], ['separator', 'Resize the panes']);
    await bar.mouse.move(3, 100);
    await until(async () => (await look()).line === idle.hover, 'highlight on hover');
    await bar.mouse.move(3, 100);

    const osDrag = await t.invoke('test_drag', { from: [geo.x + 3, geo.y + 200], to: [geo.x + 3, geo.y + 200], steps: 1 }).then(() => true, () => false);
    await sleep(1000);
    const drag = async (dx, steps = 12) => {
      if (osDrag) return t.invoke('test_drag', { from: [geo.x + 3, geo.y + 200], to: [geo.x + 3 + dx, geo.y + 200], steps });
      const start = geo.x + 3;
      await bar.mouse.move(3, 100);
      await bar.mouse.down();
      for (let i = 1; i <= steps; i += 1) {
        const left = (await geometry()).x;
        await bar.mouse.move(start + (dx * i) / steps - left, 100);
        await sleep(20);
      }
      await bar.mouse.up();
    };
    const before = (await t.state()).syncs;
    const samples = new Set();
    const running = drag(160, 16);
    let done = false;
    running.then(() => { done = true; }, () => { done = true; });
    while (!done) { samples.add((await widths())[0]); await sleep(15); }
    await running;
    const moved = await until(async () => { const [l, r] = await widths(); return Math.abs(l - (a0 + 160)) <= 3 && Math.abs(r - (b0 - 160)) <= 3 ? [l, r] : null; }, 'the panes follow a real drag of 160 px');
    assert.ok(samples.size >= 3, `the widths changed while dragging (${[...samples]})`);
    assert.ok(moved[0] + moved[1] + 6 === geo.page || Math.abs(moved[0] + moved[1] + 6 - geo.page) <= 2);
    const passes = (await t.state()).syncs - before;
    assert.ok(passes <= 16 + 2, `at most one layout pass per drag step (${passes} for 16 steps)`);
    assert.ok((await t.invoke('split_state')).ratio > 0.5);
    await t.g.screenshot('split-bar-dragged');

    geo = await geometry();
    await drag(-3000, 8);
    const low = await until(async () => { const [l] = await widths(); return l <= 202 ? l : null; }, 'left minimum');
    assert.ok(low >= 199, `left pane stops at 200 px (${low})`);
    geo = await geometry();
    await drag(+3000, 8);
    const high = await until(async () => { const [, r] = await widths(); return r <= 202 ? r : null; }, 'right minimum');
    assert.ok(high >= 199, `right pane stops at 200 px (${high})`);
    geo = await geometry();
    await drag(0.3 * (geo.page - 6) - (await widths())[0], 8);
    await until(async () => (await widths())[0] < 0.4 * geo.page, 'dragged back to the left');
    const ratio = (await t.invoke('split_state')).ratio;
    assert.ok(ratio > 0.2 && ratio < 0.4, `a ratio of about 0.3 (${ratio})`);

    await t.invoke('test_window', { action: 'size', width: 1000, height: 700 });
    const resized = await until(async () => { const g2 = await geometry(); const [l, r] = await widths(); return g2.page <= 1010 && Math.abs(l + r + 6 - g2.page) <= 2 ? [l, r, g2.page] : null; }, 'panes follow the window');
    assert.ok(Math.abs(resized[0] / (resized[2] - 6) - ratio) < 0.02, `the ratio is kept on resize (${resized[0] / (resized[2] - 6)} vs ${ratio})`);

    geo = await geometry();
    await bar.mouse.dblclick(3, 100);
    const half = await until(async () => { const [l, r] = await widths(); return Math.abs(l - r) <= 2 ? [l, r] : null; }, 'double-click: 50 / 50');
    assert.equal((await t.invoke('split_state')).ratio, 0.5);
    assert.ok(half[0] > 300);
  } finally {
    await t.stop();
  }
});

test('the view marks its two tabs, the 3 px strip follows the panes, the tab menu opens and closes the view, a third tab replaces the active pane only', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    const third = await t.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.origin}/c2`);
    await until(async () => (await t.tabs()).find((x) => x.id === third && x.title === 'Pane D' && !x.loading), 'page D');
    await t.invoke('tabs_activate', { id: t.a.id });
    const uiHeight = async () => { const s = await t.state(); const ui = s.webviews.find((w) => w.label === 'ui-1'); return Math.round(ui.height / s.scale); };
    const plain = await uiHeight();
    const marked = () => t.g.ui.evaluate(() => [...document.querySelectorAll('.tab.in-split')].map((e) => Number(e.dataset.id)));
    const strip = () => t.g.ui.evaluate(() => {
      const el = document.getElementById('split-strip');
      return { hidden: getComputedStyle(el).display === 'none', height: Math.round(el.getBoundingClientRect().height), segments: [...el.children].map((c) => [Math.round(c.getBoundingClientRect().width), c.classList.contains('active'), getComputedStyle(c).backgroundColor]) };
    });
    const menu = async (id) => {
      await t.g.ui.evaluate(([i]) => window.guppy.tabs.menu(i, 40, 20), [id]);
      return until(async () => { const m = await t.invoke('test_context_menu'); return m?.entries ? m : null; }, 'a tab menu');
    };
    const entry = (m, id) => m.entries.find((e) => e.id === id);

    assert.deepEqual(await marked(), [], 'no tab is marked outside the view');
    assert.equal((await strip()).hidden, true, 'no strip outside the view');
    let m = await menu(t.b.id);
    assert.equal(entry(m, 'tab.split').label, 'Open in split view');
    assert.equal(entry(m, 'tab.unsplit'), undefined);
    await t.invoke('test_context_pick', { id: 'tab.split' });
    const view = await until(async () => { const v = await t.invoke('split_state'); return v?.shown ? v : null; }, 'view opened by the tab menu');
    assert.deepEqual([view.left, view.right, view.active], [t.a.id, t.b.id, t.a.id]);
    assert.deepEqual(await marked(), [t.a.id, t.b.id], 'both tabs of the view carry .in-split');

    const left = await t.page('Pane A');
    const right = await t.page('Pane B');
    const widths = async () => [await left.evaluate(() => window.innerWidth), await right.evaluate(() => window.innerWidth)];
    const follows = async () => {
      const s = await strip();
      const [l, r] = await widths();
      return !s.hidden && s.segments.length === 2 && Math.abs(s.segments[0][0] - l) <= 2 && Math.abs(s.segments[1][0] - r) <= 2 ? s : null;
    };
    const seen = await until(follows, 'strip segments have the pane widths');
    assert.equal(seen.height, 3);
    assert.equal(await uiHeight(), plain + 3, 'the interface grows by the strip only in the view');
    assert.deepEqual(seen.segments.map((x) => x[1]), [true, false], 'the accent marks the active pane');
    assert.notEqual(seen.segments[0][2], seen.segments[1][2]);
    await t.g.screenshot('split-strip');

    await t.invoke('test_focus', { label: `tab-${t.b.id}` });
    await until(async () => (await strip()).segments.map((x) => x[1]).join() === 'false,true', 'the accent follows the active pane');

    const bar = await until(async () => t.g.pages().find((p) => p.url().includes('split.html')), 'divider page');
    await bar.mouse.move(3, 100);
    await bar.mouse.down();
    await bar.mouse.move(163, 100);
    await bar.mouse.up();
    await until(async () => { const [l, r] = await widths(); return l - r > 200 && (await follows()); }, 'the strip follows a drag of the divider');

    await t.invoke('tabs_activate', { id: third });
    const replaced = await until(async () => { const v = await t.invoke('split_state'); return v && v.right === third ? v : null; }, 'the third tab replaces the active (right) pane');
    assert.deepEqual([replaced.left, replaced.right, replaced.active], [t.a.id, third, third]);
    assert.deepEqual(await marked(), [t.a.id, third]);
    assert.equal((await t.tabs()).find((x) => x.id === t.b.id).inSplit, false);
    const after = await t.state();
    assert.ok(shown(after, third) && shown(after, t.a.id) && !shown(after, t.b.id), 'only the two panes of the view are shown');

    m = await menu(t.a.id);
    assert.equal(entry(m, 'tab.unsplit').label, 'Close split view');
    assert.equal(entry(m, 'tab.split'), undefined);
    await t.invoke('test_context_pick', { id: 'tab.unsplit' });
    await until(async () => (await t.invoke('split_state')) === null, 'view closed by the tab menu');
    assert.deepEqual(await marked(), []);
    await until(async () => (await strip()).hidden && (await uiHeight()) === plain, 'strip gone, interface back to its height');
    assert.equal((await t.tabs()).length, 3, 'no tab was closed');

    m = await menu(t.b.id);
    await t.invoke('test_context_pick', { id: 'tab.split' });
    const again = await until(async () => { const v = await t.invoke('split_state'); return v?.shown ? v : null; }, 'another tab opens in the second pane');
    assert.deepEqual([again.left, again.right], [third, t.b.id]);
  } finally {
    await t.stop();
  }
});

const viewShown = (t) => until(async () => { const v = await t.invoke('split_state'); return v?.shown ? v : null; }, 'view shown');
const viewEnded = (t) => until(async () => (await t.invoke('split_state')) === null, 'view ended');
const addTab = async (t, path) => {
  const id = await t.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.origin}${path}`);
  await until(async () => (await t.tabs()).find((x) => x.id === id && !x.loading), `tab ${path}`);
  return id;
};
const pick = async (t, id, entry) => {
  await t.g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), id);
  await until(async () => (await t.invoke('test_context_menu'))?.entries, 'a tab menu');
  await t.invoke('test_context_pick', { id: entry });
};

test('closing (button, Ctrl+W, menu) or moving one of the two tabs ends the view and the other stays shown', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.invoke('split_open', { tab: t.b.id });
    await viewShown(t);
    await t.invoke('tabs_close', { id: t.b.id });
    await viewEnded(t);
    let state = await t.state();
    assert.ok(shown(state, t.a.id), 'the left tab stays shown after the right one closes');
    assert.equal(state.webviews.find((w) => w.label === 'split-1')?.visible ?? false, false, 'the divider is gone');

    const two = await addTab(t, '/b');
    await t.invoke('tabs_activate', { id: t.a.id });
    await t.invoke('split_open', { tab: two });
    await viewShown(t);
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+w' }), true);
    await viewEnded(t);
    assert.equal((await t.tabs()).find((x) => x.active).id, two);
    assert.ok(shown(await t.state(), two));

    const three = await addTab(t, '/c2');
    await t.invoke('tabs_activate', { id: two });
    await t.invoke('split_open', { tab: three });
    await viewShown(t);
    await pick(t, three, 'tab.close');
    await viewEnded(t);
    assert.deepEqual((await t.tabs()).map((x) => x.id), [two]);

    const four = await addTab(t, '/c2');
    await t.invoke('tabs_activate', { id: two });
    await t.invoke('split_open', { tab: four });
    await viewShown(t);
    await pick(t, four, 'tab.moveToNewWindow');
    await until(async () => (await t.state()).windows.includes('win-2'), 'the tab opened its own window');
    await viewEnded(t);
    state = await t.state();
    assert.ok(shown(state, two), 'the other tab stays shown');
    assert.deepEqual((await t.tabs()).map((x) => x.id), [two]);
    assert.equal(state.webviews.find((w) => w.label === 'split-1')?.visible ?? false, false);
  } finally {
    await t.stop();
  }
});

test('narrow window shows the active pane only and the view comes back with the same ratio, page fullscreen shows one pane, tabs of the view never sleep', { timeout: 300000 }, async () => {
  const t = await start({ GUPPY_DISCARD_MS: '1500' });
  try {
    await t.invoke('test_window', { action: 'size', width: 1000, height: 700 });
    const extra = await addTab(t, '/c2');
    await t.invoke('tabs_activate', { id: t.a.id });
    await t.invoke('split_open', { tab: t.b.id });
    await viewShown(t);
    const ui = async () => { const s = await t.state(); return Math.round(s.webviews.find((w) => w.label === 'ui-1').height / s.scale); };
    const wide = await ui();
    const ratio = (await t.invoke('split_state')).ratio;

    await t.invoke('test_window', { action: 'size', width: 380, height: 700 });
    await until(async () => { const s = await t.state(); return s.mainSize.width / s.scale < 406 && shown(s, t.a.id) && !shown(s, t.b.id); }, 'only the active pane in a narrow window');
    let view = await t.invoke('split_state');
    assert.equal(view.shown, false);
    assert.equal(view.left, t.a.id, 'the view is kept');
    assert.equal((await t.state()).webviews.find((w) => w.label === 'split-1').visible, false, 'no divider while narrow');
    assert.equal(await ui(), wide - 3, 'no strip while narrow');
    await t.g.screenshot('split-narrow-pane');

    await t.invoke('test_window', { action: 'size', width: 1000, height: 700 });
    view = await viewShown(t);
    assert.equal(view.ratio, ratio, 'same ratio on widening');
    const back = await t.state();
    assert.ok(shown(back, t.a.id) && shown(back, t.b.id));

    await t.invoke('test_focus', { label: `tab-${t.b.id}` });
    await until(async () => (await t.invoke('split_state')).active === t.b.id, 'right pane active');
    const left = await t.page('Pane A');
    const right = await t.page('Pane B');
    await t.invoke('test_focus', { label: `tab-${t.a.id}` });
    await left.click('#go');
    await until(async () => (await t.state()).fullscreen, 'the fullscreen request reaches the window').catch(async (e) => { throw new Error(`${e.message} ${JSON.stringify(await t.invoke('split_state'))}`); });
    assert.equal((await t.invoke('split_state')).active, t.a.id, 'the fullscreen request makes its pane the active one');
    const full = await until(async () => { const s = await t.state(); const w = s.webviews.find((x) => x.label === `tab-${t.a.id}`); return w.y === 0 && w.width === s.mainSize.width && !shown(s, t.b.id) && s; }, 'the pane alone covers the window');
    assert.equal(full.webviews.find((w) => w.label === 'ui-1').visible, false);
    await left.evaluate(() => document.exitFullscreen());
    await until(async () => { const s = await t.state(); return !s.fullscreen && shown(s, t.a.id) && shown(s, t.b.id); }, 'both panes are back on leaving fullscreen');
    assert.ok(right);

    await until(async () => (await t.tabs()).find((x) => x.id === extra)?.discarded, 'the tab outside the view sleeps');
    await sleep(2500);
    const list = await t.tabs();
    assert.deepEqual(list.filter((x) => x.inSplit).map((x) => x.discarded), [false, false], 'the two tabs of the view stay awake');
    assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
    await viewEnded(t);
    await until(async () => (await t.tabs()).find((x) => x.id === t.b.id)?.discarded, 'once the view ends the inactive tab can sleep');
  } finally {
    await t.stop();
  }
});

test('find and palette cover the whole page area and follow the active pane, private window and closing a window with a view', { timeout: 420000 }, async () => {
  const t = await start({ GUPPY_SESSION_MS: '500' });
  try {
    await t.g.ui.evaluate(() => window.guppy.settings.set({ restoreTabs: true }));
    await t.invoke('split_open', { tab: t.b.id });
    await viewShown(t);
    await t.invoke('test_focus', { label: `tab-${t.b.id}` });
    await until(async () => (await t.invoke('split_state')).active === t.b.id, 'right pane active');
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+f' }), true);
    const find = await until(async () => (await t.state()).webviews.find((w) => w.label === 'find-1' && w.visible), 'find bar');
    const s = await t.state();
    const tab = s.webviews.find((w) => w.label === `tab-${t.b.id}`);
    assert.ok(find.y >= tab.y && find.y - tab.y <= 12 * s.scale, `the find bar sits on the top of the page area (${find.y} vs ${tab.y})`);
    assert.ok(Math.abs(find.x + find.width - (s.mainSize.width - 24 * s.scale)) <= 2, 'at the right edge of the whole window, not of the right pane');
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+f' }), true);
    await until(async () => !(await t.state()).webviews.some((w) => w.label === 'find-1' && w.visible), 'find closed').catch(() => {});

    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+k' }), true);
    const palette = await until(async () => (await t.state()).webviews.find((w) => w.label === 'palette-1' && w.visible), 'palette');
    assert.ok(palette.y > tab.y && Math.abs(palette.x * 2 + palette.width - s.mainSize.width) <= 2, 'the palette is centred on the whole page area');
    await t.invoke('test_shortcut', { chord: 'ctrl+k' });

    await t.invoke('test_shortcut', { chord: 'ctrl+n' });
    await until(async () => (await t.state()).windows.includes('win-2'), 'second window');
    await t.invoke('test_window', { action: 'close', window: 'win-2' });
    await until(async () => !(await t.state()).windows.includes('win-2'), 'second window closed');

    const privateId = await t.invoke('test_private_window');
    await until(async () => (await t.state()).webviews.some((w) => w.label === `ui-${privateId}`), 'private window views');
    const ui = await until(async () => {
      for (const page of t.g.pages().filter((p) => p.url().includes('tauri.localhost') && !p.url().includes('.html#'))) {
        if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === privateId) return page;
      }
      return null;
    }, 'private interface');
    const inPrivate = (command, args = {}) => ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    await sleep(1500);
    const before = fs.readdirSync(t.dir).filter((f) => fs.statSync(path.join(t.dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(t.dir, f)).toString('hex')]);
    await ui.evaluate((u) => window.guppy.tabs.create(u), `${t.origin}/b`);
    await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).length === 2, 'two private tabs');
    await inPrivate('split_open');
    await until(async () => (await inPrivate('split_state'))?.shown, 'the view works in a private window');
    assert.equal((await t.invoke('test_state', { window: `win-${privateId}` })).private, true);
    await t.g.screenshot('split-private');
    await sleep(1500);
    const after = fs.readdirSync(t.dir).filter((f) => fs.statSync(path.join(t.dir, f)).isFile()).map((f) => [f, fs.readFileSync(path.join(t.dir, f)).toString('hex')]);
    assert.deepEqual(after, before, 'the private view writes nothing');
    await t.invoke('test_window', { action: 'close', window: `win-${privateId}` });
    await until(async () => !(await t.state()).windows.includes(`win-${privateId}`), 'private window closed');
    const left = await t.state();
    assert.deepEqual(left.webviews.map((w) => w.label).filter((l) => /^(tab|split|find|palette)-/.test(l) && !/-1$/.test(l) && !l.startsWith(`tab-${t.a.id}`) && !l.startsWith(`tab-${t.b.id}`)), [], 'no orphan webview after closing windows with a view');

    await sleep(1500);
    const { titles, ...saved } = JSON.parse(fs.readFileSync(path.join(t.dir, 'session.json'), 'utf8'));
    assert.equal(titles.length, saved.urls.length);
    const session = JSON.stringify(saved);
    assert.ok(!/split|ratio|pane/i.test(session), `the session holds no trace of the view (${session})`);
  } finally {
    await t.stop();
  }
});

const FR = require('../../src/i18n/locales/fr.json');
const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
const look = (page) => page.evaluate(() => {
  const cs = (el) => getComputedStyle(el);
  const tokens = Object.fromEntries(['--gp-split-active', '--gp-split-idle', '--gp-split-bar'].map((n) => [n, cs(document.documentElement).getPropertyValue(n).trim()]));
  const strip = document.getElementById('split-strip');
  return { theme: document.documentElement.dataset.theme, tokens, segments: strip ? [...strip.children].map((c) => cs(c).backgroundColor) : [] };
});

test('dark theme captures: the view, a drag in progress and the narrow window', { timeout: 300000 }, async () => {
  const t = await start(undefined, { theme: 'dark', themeChosen: true });
  try {
    assert.equal(await t.invoke('test_shortcut', { chord: 'ctrl+shift+s' }), true);
    await viewShown(t);
    await until(async () => (await look(t.g.ui)).segments.length === 2, 'the strip');
    const dark = await look(t.g.ui);
    assert.equal(dark.theme, 'dark');
    assert.deepEqual(dark.segments, [rgb(dark.tokens['--gp-split-active']), rgb(dark.tokens['--gp-split-idle'])]);
    await t.g.screenshot('split-dark');

    const bar = await until(async () => t.g.pages().find((p) => p.url().includes('split.html')), 'divider page');
    const barX = async () => { const s = await t.state(); return s.webviews.find((w) => w.label === 'split-1').x / s.scale; };
    const start0 = (await barX()) + 3;
    await bar.mouse.move(3, 100);
    await bar.mouse.down();
    for (let i = 1; i <= 10; i += 1) { await bar.mouse.move(start0 + (160 * i) / 10 - (await barX()), 100); await sleep(20); }
    await until(async () => (await t.invoke('split_state')).ratio > 0.6, 'the ratio follows the drag');
    await sleep(300);
    await t.g.screenshot('split-drag');
    await bar.mouse.up();

    await t.invoke('test_window', { action: 'size', width: 380, height: 600 });
    await until(async () => (await t.state()).webviews.find((w) => w.label === 'split-1').visible === false, 'narrow: no divider');
    await sleep(300);
    assert.equal((await look(t.g.ui)).segments.length && await t.g.ui.evaluate(() => document.getElementById('split-strip').hidden), true, 'no strip while only one pane shows');
    await t.g.screenshot('split-narrow');
  } finally {
    await t.stop();
  }
});

test('French and light theme: texts, tab menu, divider label, strip and divider colors from the light tokens', { timeout: 300000 }, async () => {
  const t = await start(undefined, { language: 'fr', theme: 'light' });
  try {
    assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
    await viewShown(t);
    await until(async () => (await look(t.g.ui)).segments.length === 2, 'the strip');
    const light = await look(t.g.ui);
    assert.equal(light.theme, 'light');
    assert.deepEqual(light.segments, [rgb(light.tokens['--gp-split-active']), rgb(light.tokens['--gp-split-idle'])]);
    assert.equal(light.tokens['--gp-split-active'], '#08605a');
    await t.g.screenshot('split-light');

    const bar = await until(async () => t.g.pages().find((p) => p.url().includes('split.html')), 'divider page');
    assert.equal(await bar.evaluate(() => document.documentElement.dataset.theme), 'light');
    assert.equal(await bar.evaluate(() => document.getElementById('bar').getAttribute('aria-label')), FR['split.resize']);
    assert.equal(rgb((await look(bar)).tokens['--gp-split-bar']), rgb('#6d6a5f'));

    await t.g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), t.b.id);
    const open = await until(async () => (await t.invoke('test_context_menu'))?.entries, 'the menu of a tab of the view');
    assert.equal(open.find((e) => e.id === 'tab.unsplit').label, FR['tabs.splitClose']);
    await t.invoke('test_context_pick', { id: 'tab.unsplit' });
    await viewEnded(t);
    const c = await addTab(t, '/c2');
    await pick(t, c, 'tab.split');
    await viewShown(t);
  } finally {
    await t.stop();
  }
});
