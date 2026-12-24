// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const FR = require('../../src/i18n/locales/fr.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(80);
  }
  throw new Error('timed out: ' + label);
}


const body = (name) => `<!doctype html><title>${name}</title><body style="margin:0;background:${name.startsWith('alpha') ? '#cde' : '#edc'}"><h1>${name}</h1><input id=t style="width:80%"><div style="height:3000px"></div><a id=next href="/${name}2">next</a> <a id=blank target=_blank href="/gamma">blank</a></body>`;

async function start(env, settings) {
  const hits = {};
  const server = http.createServer((request, response) => {
    const name = request.url.split(/[#?]/)[0].slice(1) || 'alpha';
    hits[name] = (hits[name] || 0) + 1;
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(body(name));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  const other = `http://localhost:${port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-split-review-'));
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  const g = await launchApp({ language: settings?.language ?? 'en', userDataDir: dir, env });
  const errors = [];
  g.ui.on('pageerror', (e) => errors.push(`ui: ${e.message}`));
  const t = { g, port, origin, other, hits, errors, dir };
  t.invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  t.state = (window) => t.invoke('test_state', window ? { window } : {});
  t.tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  t.press = async (chord, window) => assert.equal(await t.invoke('test_shortcut', { chord, window }), true, `${chord} is bound`);
  t.open = async (url, title) => {
    const id = await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    await until(async () => (await t.tabs()).find((x) => x.id === id && x.title === title && !x.loading), `tab ${title}`);
    return id;
  };
  const first = (await until(async () => (await t.tabs()).find((x) => x.active), 'first tab')).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/alpha`]);
  await until(async () => (await t.tabs()).find((x) => x.id === first && x.title === 'alpha' && !x.loading), 'page alpha');
  t.a = first;
  t.b = await t.open(`${origin}/beta`, 'beta');
  await t.invoke('tabs_activate', { id: t.a });
  t.stop = async () => { await g.close().catch(() => {}); server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return t;
}

const pageOf = (t, title) => until(async () => {
  for (const p of t.g.pages()) {
    if (p.url().includes(`:${t.port}`) && (await p.title().catch(() => '')) === title) return p;
  }
  return null;
}, `page ${title}`);

const barPage = async (t) => {
  const bar = await until(async () => {
    const page = t.g.pages().find((p) => p.url().includes('split.html'));
    return page && (await page.evaluate(() => document.readyState === 'complete' && !!window.guppySplit)) && page;
  }, 'divider page');
  if (!t.watched?.has(bar)) {
    t.watched = (t.watched ?? new WeakSet()).add(bar);
    bar.on('pageerror', (e) => t.errors.push(`bar: ${e.message}`));
  }
  return bar;
};

const viewShown = (t) => until(async () => { const v = await t.invoke('split_state'); return v?.shown ? v : null; }, 'view shown');
const viewEnded = (t) => until(async () => (await t.invoke('split_state')) === null, 'view ended');
const sortIds = (ids) => [...ids].sort((p, q) => p - q);

async function problem(t, ignore = []) {
  const [view, s, list] = await Promise.all([t.invoke('split_state'), t.state(), t.tabs()]);
  const ids = list.map((x) => x.id);
  const active = list.find((x) => x.active);
  const k = s.scale;
  const w = (label) => {
    const x = s.webviews.find((v) => v.label === label);
    return x && { x: x.x / k, y: x.y / k, w: x.width / k, h: x.height / k, visible: x.visible };
  };
  const width = s.mainSize.width / k;
  const height = s.mainSize.height / k;
  const views = s.webviews.filter((v) => /^tab-\d+$/.test(v.label) && !ignore.includes(Number(v.label.slice(4))));
  const orphan = views.find((v) => !ids.includes(Number(v.label.slice(4))));
  if (orphan) return `orphan webview ${orphan.label}`;
  if (!active) return 'no active tab';
  const visible = sortIds(views.filter((v) => v.visible).map((v) => Number(v.label.slice(4))));
  const bar = w('split-1');
  const marked = sortIds(list.filter((x) => x.inSplit).map((x) => x.id));
  const pair = view ? sortIds([view.left, view.right]) : [];
  if (marked.join() !== pair.join()) return `marked tabs ${marked} against the view ${pair}`;
  const near = (p, q) => Math.abs(p - q) <= 1.5;
  const dom = await t.g.ui.evaluate(() => ({ active: [...document.querySelectorAll('.tab.active')].map((e) => Number(e.dataset.id)), marks: [...document.querySelectorAll('.tab.in-split')].map((e) => Number(e.dataset.id)).sort((p, q) => p - q) }));
  if (dom.active.join() !== String(active.id)) return `the tab bar highlights ${dom.active} while ${active.id} is active`;
  if (dom.marks.join() !== pair.join()) return `the tab bar marks ${dom.marks} against ${pair}`;
  if (!view) {
    if (bar) return 'a divider webview outlives the view';
    const only = w(`tab-${active.id}`);
    if (visible.join() !== String(active.id)) return `shown ${visible} while ${active.id} is active and there is no view`;
    return near(only.w, width) ? '' : `the lone tab is ${only.w} wide in a ${width} window`;
  }
  if (!ids.includes(view.left) || !ids.includes(view.right) || view.left === view.right) return `the view holds ${view.left} and ${view.right} among ${ids}`;
  if (!pair.includes(active.id) || view.active !== active.id) return `active ${active.id} is not a pane of ${pair}`;
  if (!view.shown) {
    if (bar?.visible) return 'divider visible while one pane shows';
    return visible.join() === String(active.id) ? '' : `narrow window shows ${visible}`;
  }
  if (visible.join() !== pair.join()) return `shown ${visible} against the panes ${pair}`;
  if (!bar?.visible) return 'no visible divider';
  const left = w(`tab-${view.left}`);
  const right = w(`tab-${view.right}`);
  const ui = w('ui-1');
  if (!near(bar.w, 6)) return `divider ${bar.w} px wide`;
  if (!near(left.x + left.w, bar.x) || !near(bar.x + bar.w, right.x) || !near(right.x + right.w, width)) return `panes not contiguous: ${left.x}+${left.w} | ${bar.x}+${bar.w} | ${right.x}+${right.w} of ${width}`;
  if (left.w < 199 || right.w < 199) return `a pane under 200 px: ${left.w} / ${right.w}`;
  if (![right.y, bar.y].every((y) => near(left.y, y)) || ![right.h, bar.h].every((h) => near(left.h, h))) return 'panes and divider are not aligned';
  if (!near(left.y, ui.h) || !near(left.y + left.h, height)) return `page area ${left.y}..${left.y + left.h} under an interface of ${ui.h} in ${height}`;
  const usable = width - 6;
  const expected = Math.max(200, Math.min(usable - 200, Math.round(usable * view.ratio)));
  if (!near(left.w, expected)) return `left pane ${left.w} instead of ${expected} for the ratio ${view.ratio}`;
  const strip = await t.g.ui.evaluate(() => {
    const el = document.getElementById('split-strip');
    return { hidden: getComputedStyle(el).display === 'none', parts: [...el.children].map((c) => [c.getBoundingClientRect().width, c.classList.contains('active')]), omnibox: document.getElementById('omnibox').value, typing: document.activeElement === document.getElementById('omnibox') };
  });
  if (strip.hidden || strip.parts.length !== 2) return `strip ${JSON.stringify(strip)}`;
  if (Math.abs(strip.parts[0][0] - left.w) > 2 || Math.abs(strip.parts[1][0] - right.w) > 2) return `strip ${strip.parts.map((x) => x[0])} against ${left.w} / ${right.w}`;
  if (strip.parts[0][1] !== (active.id === view.left) || strip.parts[1][1] !== (active.id === view.right)) return `strip accent ${strip.parts.map((x) => x[1])} with ${active.id} active`;
  if (/^http/.test(active.url) && !strip.typing && strip.omnibox !== active.url) return `omnibox shows ${strip.omnibox} for ${active.url}`;
  const hit = async (x, y) => t.invoke('test_hit', { x, y });
  const midY = left.y + left.h / 2;
  const reached = [await hit(left.x + left.w / 2, midY), await hit(bar.x + 3, midY), await hit(right.x + right.w / 2, midY), await hit(left.x + 10, 1), await hit(left.x + left.w - 1, midY), await hit(right.x + 1, midY)];
  const wanted = [`tab-${view.left}`, 'split-1', `tab-${view.right}`, 'ui-1', `tab-${view.left}`, `tab-${view.right}`];
  if (reached.join() !== wanted.join()) return `a click reaches ${reached} instead of ${wanted}`;
  return '';
}

async function holds(t, label, ignore) {
  let last = '';
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    last = await problem(t, ignore).catch((e) => `error ${e.message}`);
    if (!last) return;
    await sleep(100);
  }
  throw new Error(`${label}: ${last}`);
}

async function dragBy(t, dx, steps = 10) {
  const bar = await barPage(t);
  const at = async () => { const s = await t.state(); return s.webviews.find((w) => w.label === 'split-1').x / s.scale; };
  const origin = (await at()) + 3;
  await bar.mouse.move(3, 100);
  await bar.mouse.down();
  for (let i = 1; i <= steps; i += 1) {
    await bar.mouse.move(origin + (dx * i) / steps - (await at()), 100);
    await sleep(20);
  }
  await bar.mouse.up();
}

const widthsOf = async (t) => {
  const v = await t.invoke('split_state');
  const s = await t.state();
  const of = (id) => s.webviews.find((w) => w.label === `tab-${id}`).width / s.scale;
  return { view: v, left: of(v.left), right: of(v.right), page: s.mainSize.width / s.scale };
};

const closeButton = (t, id) => t.g.ui.evaluate((i) => document.querySelector(`.tab[data-id="${i}"] .close`).click(), id);
const pick = async (t, id, entry) => {
  await t.g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), id);
  await until(async () => (await t.invoke('test_context_menu'))?.entries, 'a tab menu');
  await t.invoke('test_context_pick', { id: entry });
};
const focusPane = async (t, id) => {
  await t.invoke('test_focus', { label: `tab-${id}` });
  await until(async () => (await t.tabs()).find((x) => x.active)?.id === id, `pane ${id} active`);
};

test('two real pages: each one in its pane at the right width, a pane navigates alone, scroll and typing survive pane switches', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await holds(t, 'view open');
    const left = await pageOf(t, 'alpha');
    const right = await pageOf(t, 'beta');
    assert.equal(await left.evaluate(() => document.querySelector('h1').textContent), 'alpha');
    assert.equal(await right.evaluate(() => document.querySelector('h1').textContent), 'beta');
    assert.ok(left.url().endsWith('/alpha') && right.url().endsWith('/beta'));
    const w = await widthsOf(t);
    assert.ok(Math.abs((await left.evaluate(() => window.innerWidth)) - w.left) <= 1.5, 'the page of the left pane is as wide as its webview');
    assert.ok(Math.abs((await right.evaluate(() => window.innerWidth)) - w.right) <= 1.5);
    assert.ok(Math.abs(w.left + w.right + 6 - w.page) <= 1.5);
    await t.g.screenshot('split-review-pages');
    await t.g.screenshot('split-review-left', left);
    await t.g.screenshot('split-review-right', right);

    await focusPane(t, t.a);
    await left.focus('#t');
    await left.keyboard.type('typed left');
    await left.evaluate(() => window.scrollTo(0, 500));
    await focusPane(t, t.b);
    await right.focus('#t');
    await right.keyboard.type('typed right');
    await right.evaluate(() => window.scrollTo(0, 300));
    for (let i = 0; i < 3; i += 1) {
      await focusPane(t, t.a);
      await focusPane(t, t.b);
    }
    const read = (p) => p.evaluate(() => [Math.round(window.scrollY), document.getElementById('t').value].join('|'));
    assert.equal(await read(left), '500|typed left');
    assert.equal(await read(right), '300|typed right');

    const before = await t.tabs();
    await right.click('#next');
    await until(async () => (await t.tabs()).find((x) => x.id === t.b).title === 'beta2', 'the right pane navigated');
    const after = await t.tabs();
    const was = before.find((x) => x.id === t.a);
    const now = after.find((x) => x.id === t.a);
    assert.deepEqual([now.title, now.url, now.canGoBack, now.canGoForward], [was.title, was.url, was.canGoBack, was.canGoForward], 'the left pane did not move');
    assert.equal(await read(left), '500|typed left');
    assert.equal((await t.invoke('split_state')).active, t.b);
    await holds(t, 'after the right navigation');

    await t.press('alt+left');
    await until(async () => (await t.tabs()).find((x) => x.id === t.b).title === 'beta', 'back in the right pane');
    assert.equal((await t.tabs()).find((x) => x.id === t.a).title, 'alpha');
    await t.press('alt+right');
    await until(async () => (await t.tabs()).find((x) => x.id === t.b).title === 'beta2', 'forward in the right pane');

    await focusPane(t, t.a);
    const leftPage = await pageOf(t, 'alpha');
    await leftPage.click('#next');
    await until(async () => (await t.tabs()).find((x) => x.id === t.a).title === 'alpha2', 'the left pane navigated');
    assert.equal((await t.tabs()).find((x) => x.id === t.b).title, 'beta2', 'the right pane did not move');
    await holds(t, 'after both navigations');
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

test('a fast, long, back and forth drag of the divider, even outside the window, keeps the bounds, the sum and one layout pass per move', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    const bar = await barPage(t);
    const sample = [];
    let running = true;
    const watcher = (async () => {
      while (running) {
        const w = await widthsOf(t).catch(() => null);
        if (w) sample.push(w);
      }
    })();
    const before = (await t.state()).syncs;
    let moves = 0;
    await bar.mouse.move(3, 100);
    await bar.mouse.down();
    for (let i = 0; i < 300; i += 1) {
      const x = i === 100 ? -6000 : i === 160 ? 6000 : 3 + 500 * Math.sin(i / 10);
      await bar.mouse.move(x, 100 + (i % 7));
      moves += 1;
    }
    await bar.mouse.move(9000, 100);
    await bar.mouse.up();
    running = false;
    await watcher;
    const burst = (await t.state()).syncs - before;
    assert.ok(sample.length > 5, `the widths were sampled (${sample.length})`);
    for (const s of sample) assert.ok(s.left >= 199 && s.right >= 199, `a pane went under 200 px: ${s.left} / ${s.right}`);
    assert.ok(burst <= moves + 3, `${burst} layout passes for ${moves} moves`);
    await holds(t, 'after the fast drag');
    const ratio = (await t.invoke('split_state')).ratio;
    const final = await widthsOf(t);
    assert.ok(ratio >= 200 / (final.page - 6) - 0.002 && ratio <= 1 - 200 / (final.page - 6) + 0.002, `ratio ${ratio} stays inside the bounds`);
    const quiet = (await t.state()).syncs;
    await sleep(800);
    assert.equal((await t.state()).syncs, quiet, 'no layout pass goes on after the button is released');
    assert.equal(await bar.evaluate(() => document.getElementById('bar').classList.contains('dragging')), false, 'the bar leaves the dragging look');
    await t.g.screenshot('split-review-drag');

    for (let i = 0; i < 200; i += 1) {
      await t.invoke('split_drag', { screenX: Math.round(-4000 + Math.random() * 12000), done: i === 199 });
    }
    await holds(t, 'after 200 direct drag commands');
    await t.invoke('split_drag', { screenX: -1e9, done: false });
    await holds(t, 'extreme negative position');
    assert.ok((await widthsOf(t)).left >= 199);
    await t.invoke('split_drag', { screenX: 1e9, done: true });
    await holds(t, 'extreme positive position');
    assert.ok((await widthsOf(t)).right >= 199);

    await until(async () => {
      if ((await t.invoke('split_state')).ratio === 0.5) return true;
      await bar.mouse.dblclick(3, 100);
      await sleep(400);
      return (await t.invoke('split_state')).ratio === 0.5;
    }, 'double-click resets to 50 / 50', 45000);
    await holds(t, 'after the reset');

    await bar.mouse.move(3, 100);
    await bar.mouse.down();
    await bar.mouse.move(80, 100);
    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await bar.mouse.up().catch(() => {});
    await holds(t, 'view closed while the divider is held');
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await holds(t, 'view reopened after a held divider');
    await dragBy(t, 120);
    assert.ok((await t.invoke('split_state')).ratio > 0.5, 'the new divider drags');

    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await t.invoke('split_drag', { screenX: 300, done: true });
    await t.invoke('split_reset');
    assert.equal(await t.invoke('split_state'), null);
    assert.equal((await t.state()).webviews.some((w) => w.label === 'split-1'), false, 'a late drag does not bring the divider back');
    await holds(t, 'late drag on a closed view');
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

const heldNarrow = async (t) => {
  const grabbed = await barPage(t);
  await grabbed.mouse.move(3, 100);
  await grabbed.mouse.down();
  await grabbed.mouse.move(40, 100);
  await sleep(300);
  const ratio = (await t.invoke('split_state')).ratio;
  await t.invoke('test_window', { action: 'size', width: 380, height: 700 });
  await until(async () => !(await t.invoke('split_state')).shown, 'narrow while the divider is held');
  await grabbed.mouse.up().catch(() => {});
  await t.invoke('test_window', { action: 'size', width: 1100, height: 700 });
  return ratio;
};

test('a divider held while the window narrows, then released: the ratio is kept for the widening', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    const held = await heldNarrow(t);
    assert.ok(held !== 0.5, `the drag moved the ratio (${held})`);
    await viewShown(t);
    await sleep(500);
    assert.equal((await t.invoke('split_state')).ratio, held, 'the ratio of the divider before the window narrowed');
  } finally {
    await t.stop();
  }
});

test('a divider held while the window narrows, then released: the strip follows the view after the widening', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    for (let i = 0; i < 6; i += 1) {
      await heldNarrow(t);
      await viewShown(t);
      await holds(t, `round ${i} widened`);
    }
  } finally {
    await t.stop();
  }
});

test('resizing the window wide, narrow, wide again and many times in a row keeps the ratio and a 3 px strip over a 6 px bar', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_window', { action: 'size', width: 1300, height: 800 });
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await dragBy(t, -260);
    const ratio = (await t.invoke('split_state')).ratio;
    assert.ok(ratio > 0.2 && ratio < 0.4, `a ratio of about 0.3 (${ratio})`);
    await holds(t, 'wide');
    const uiHeight = async () => { const s = await t.state(); return Math.round(s.webviews.find((w) => w.label === 'ui-1').height / s.scale); };
    const withStrip = await uiHeight();
    await t.g.screenshot('split-review-wide');

    for (const [width, height] of [[900, 700], [700, 600], [430, 600], [1300, 800], [380, 600], [407, 500], [1000, 650], [405, 500], [1300, 800]]) {
      await t.invoke('test_window', { action: 'size', width, height });
      await holds(t, `${width} x ${height}`);
      assert.equal((await t.invoke('split_state')).ratio, ratio, `the stored ratio is untouched at ${width}`);
      const s = await t.state();
      const page = s.mainSize.width / s.scale;
      const expected = page >= 406 ? withStrip : withStrip - 3;
      assert.equal(await uiHeight(), expected, `strip height at ${width}`);
    }
    const wide = await widthsOf(t);
    assert.ok(Math.abs(wide.left / (wide.page - 6) - ratio) < 0.01, `the same ratio after the round trip (${wide.left / (wide.page - 6)} vs ${ratio})`);

    for (let i = 0; i < 16; i += 1) {
      await t.invoke('test_window', { action: 'size', width: i % 2 ? 420 : 1250, height: 520 + (i % 3) * 60 });
    }
    await t.invoke('test_window', { action: 'size', width: 1250, height: 700 });
    await holds(t, 'after sixteen quick resizes');
    assert.equal((await t.invoke('split_state')).ratio, ratio);
    const settled = await widthsOf(t);
    assert.ok(Math.abs(settled.left / (settled.page - 6) - ratio) < 0.01);
    await t.g.screenshot('split-review-resized');

    await t.invoke('test_window', { action: 'maximize' });
    await holds(t, 'maximized');
    await t.invoke('test_window', { action: 'unmaximize' });
    await holds(t, 'restored');
    await t.invoke('test_window', { action: 'size', width: 1000, height: 120 });
    await sleep(500);
    assert.ok((await t.state()).webviews.length > 0, 'the application still answers in a very flat window');
    await t.invoke('test_window', { action: 'size', width: 1000, height: 700 });
    await holds(t, 'after a very flat window');
    assert.equal((await t.invoke('split_state')).ratio, ratio);
  } finally {
    await t.stop();
  }
});

test('closing by the button and Ctrl+W, reopening by shortcut and menu, reopening with other tabs, a view of two tabs whose active tab closes', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    const c = await t.open(`${t.origin}/gamma`, 'gamma');
    const d = await t.open(`${t.origin}/delta`, 'delta');
    await t.invoke('tabs_activate', { id: t.a });
    await t.press('ctrl+shift+s');
    const view = await viewShown(t);
    assert.deepEqual([view.left, view.right], [t.a, t.b]);
    await holds(t, 'opened');

    await closeButton(t, t.b);
    await viewEnded(t);
    await holds(t, 'right tab closed by its button');
    assert.deepEqual((await t.tabs()).map((x) => x.id), [t.a, c, d]);

    await t.press('ctrl+shift+s');
    const second = await viewShown(t);
    assert.deepEqual([second.left, second.right], [t.a, c]);
    await holds(t, 'reopened with the next tab');
    await dragBy(t, 150);
    assert.ok((await t.invoke('split_state')).ratio > 0.5);
    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await holds(t, 'closed by the shortcut');
    assert.equal((await t.tabs()).length, 3, 'no tab lost');
    assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
    const third = await viewShown(t);
    assert.deepEqual([third.left, third.right], [t.a, c]);
    assert.equal(third.ratio, 0.5, 'a reopened view starts at 50 / 50');
    await holds(t, 'reopened by the menu');

    await t.press('ctrl+w');
    await viewEnded(t);
    assert.equal((await t.tabs()).find((x) => x.active).id, c, 'the other tab of the view becomes the active one');
    await holds(t, 'active pane closed by Ctrl+W');
    assert.deepEqual((await t.tabs()).map((x) => x.id), [c, d]);
    await t.press('ctrl+shift+t');
    await until(async () => (await t.tabs()).length === 3, 'a closed tab is back');
    assert.equal(await t.invoke('split_state'), null, 'restoring a tab does not bring the view back');
    await holds(t, 'closed tab restored');

    await t.invoke('tabs_activate', { id: d });
    await t.press('ctrl+shift+s');
    const fourth = await viewShown(t);
    assert.equal(fourth.left, d);
    assert.notEqual(fourth.right, d);
    await holds(t, 'reopened with other tabs');
    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await t.invoke('tabs_activate', { id: c });
    await pick(t, d, 'tab.split');
    const fifth = await viewShown(t);
    assert.deepEqual([fifth.left, fifth.right], [c, d]);
    await holds(t, 'opened from the menu of a tab');

    const spare = (await t.tabs()).map((x) => x.id).find((id) => id !== c && id !== d);
    await t.invoke('tabs_close', { id: spare });
    await holds(t, 'a tab outside the view closed');
    assert.equal((await t.invoke('split_state')).left, c, 'the view survives');
    await t.invoke('tabs_activate', { id: c });
    await closeButton(t, c);
    await viewEnded(t);
    await holds(t, 'two tabs, the active one closed');
    assert.deepEqual((await t.tabs()).map((x) => x.id), [d]);
    await t.press('ctrl+shift+s');
    const sixth = await viewShown(t);
    assert.equal(sixth.left, d);
    assert.equal((await t.tabs()).length, 2, 'a lone tab gets a new tab on the right');
    await holds(t, 'lone tab split');
    await t.g.screenshot('split-review-reopened');
    const lone = (await t.tabs()).find((x) => x.active).id;
    await t.invoke('split_close');
    await t.invoke('split_open', { tab: lone }).catch(() => {});
    await holds(t, 'a view never holds the same tab twice');
  } finally {
    await t.stop();
  }
});

test('twenty open / close round trips leave the same webviews, never an orphan divider, and no tab lost', { timeout: 600000 }, async () => {
  const t = await start();
  try {
    const c = await t.open(`${t.origin}/gamma`, 'gamma');
    await t.invoke('tabs_activate', { id: t.a });
    const names = async () => (await t.state()).webviews.map((w) => w.label).sort();
    const base = await names();
    const ids = (await t.tabs()).map((x) => x.id);
    const cycle = [t.a, t.b, c];
    for (let i = 0; i < 20; i += 1) {
      const lead = cycle[i % 3];
      const partner = cycle[(i + 1) % 3];
      await t.invoke('tabs_activate', { id: lead });
      const how = i % 4;
      if (how === 0) await t.press('ctrl+shift+s');
      else if (how === 1) assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
      else if (how === 2) await t.invoke('split_open', { tab: partner });
      else await pick(t, partner, 'tab.split');
      const view = await viewShown(t);
      assert.equal(view.left, lead, `round ${i}: the active tab leads`);
      await holds(t, `round ${i} open`);
      assert.deepEqual(await names(), [...base, 'split-1'].sort(), `round ${i}: only the divider was added`);
      if (i % 5 === 0) await dragBy(t, i % 2 ? -120 : 120, 6);
      if (how === 0) await t.press('ctrl+shift+s');
      else if (how === 1) assert.equal(await t.invoke('test_menu_pick', { id: 'splitView' }), true);
      else if (how === 2) await t.invoke('split_close');
      else await pick(t, view.right, 'tab.unsplit');
      await viewEnded(t);
      await until(async () => (await names()).join() === base.join(), `round ${i}: webviews back to ${base.length}`, 6000).catch(async (e) => { throw new Error(`${e.message}, found ${(await names()).join(' ')}`); });
      await holds(t, `round ${i} closed`);
      assert.deepEqual((await t.tabs()).map((x) => x.id), ids, `round ${i}: no tab lost or added`);
    }

    for (let i = 0; i < 30; i += 1) await t.press('ctrl+shift+s');
    await sleep(300);
    await holds(t, 'after thirty unwaited toggles');
    if (await t.invoke('split_state')) await t.invoke('split_close');
    await viewEnded(t);
    await until(async () => (await names()).join() === base.join(), 'webviews back after the toggle storm', 6000).catch(async (e) => { throw new Error(`${e.message}, found ${(await names()).join(' ')}`); });
    assert.deepEqual((await t.tabs()).map((x) => x.id), ids);
    for (let i = 0; i < 12; i += 1) {
      await t.invoke('split_open').catch(() => {});
      await t.invoke('split_close');
      await t.invoke('split_open', { tab: t.b }).catch(() => {});
    }
    await t.invoke('split_close');
    await viewEnded(t);
    await until(async () => (await names()).join() === base.join(), 'webviews back after the command storm', 6000).catch(async (e) => { throw new Error(`${e.message}, found ${(await names()).join(' ')}`); });
    await holds(t, 'after the command storm');
    assert.deepEqual((await t.tabs()).map((x) => x.id), ids);
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

test('shortcuts during the view act on the active pane only: reload, history, zoom, omnibox, focus, tab cycling', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [t.b, `${t.other}/beta`]);
    await until(async () => (await t.tabs()).find((x) => x.id === t.b && x.url === `${t.other}/beta` && !x.loading), 'beta on localhost');
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await holds(t, 'open');
    const omnibox = () => t.g.ui.evaluate(() => document.getElementById('omnibox').value);
    assert.equal(await omnibox(), `${t.origin}/alpha`);
    await focusPane(t, t.b);
    await until(async () => (await omnibox()) === `${t.other}/beta`, 'the omnibox follows the right pane');
    await until(async () => (await t.state()).title.includes('beta'), 'the window title follows the right pane');
    await focusPane(t, t.a);
    await until(async () => (await omnibox()) === `${t.origin}/alpha`, 'and the left pane again');
    await until(async () => (await t.state()).title.includes('alpha'), 'the window title follows the left pane');

    await focusPane(t, t.b);
    await t.g.ui.fill('#omnibox', `${t.other}/delta`);
    await t.g.ui.press('#omnibox', 'Enter');
    await until(async () => (await t.tabs()).find((x) => x.id === t.b).title === 'delta', 'the omnibox navigates the active pane');
    assert.equal((await t.tabs()).find((x) => x.id === t.a).title, 'alpha', 'the other pane did not move');
    await holds(t, 'after the omnibox navigation');

    const before = { ...t.hits };
    const leftBack = (await t.tabs()).find((x) => x.id === t.a).canGoBack;
    await t.press('ctrl+r');
    await until(async () => t.hits.delta === before.delta + 1, 'the active pane reloaded');
    await sleep(500);
    assert.equal(t.hits.alpha, before.alpha, 'the other pane did not reload');
    await t.press('alt+left');
    await until(async () => (await t.tabs()).find((x) => x.id === t.b).title === 'beta', 'back acts on the active pane');
    assert.equal((await t.tabs()).find((x) => x.id === t.a).canGoBack, leftBack);

    const left = await pageOf(t, 'alpha');
    const right = await pageOf(t, 'beta');
    const inner = (p) => p.evaluate(() => window.innerWidth);
    const [lw, rw] = [await inner(left), await inner(right)];
    await t.press('ctrl+plus');
    await until(async () => (await inner(right)) < rw - 10, 'zoom in on the active pane');
    assert.equal(await inner(left), lw, 'the other pane keeps its zoom');
    await focusPane(t, t.a);
    await t.press('ctrl+minus');
    await until(async () => (await inner(left)) > lw + 10, 'zoom out on the other pane once active');
    assert.ok((await inner(right)) < rw - 10, 'the right zoom stays');
    await t.press('ctrl+0');
    await until(async () => (await inner(left)) === lw, 'zoom reset');
    await focusPane(t, t.b);
    await t.press('ctrl+0');
    await until(async () => (await inner(right)) === rw, 'zoom reset on the right');
    await holds(t, 'after the zoom');

    await t.press('ctrl+l');
    await until(async () => t.g.ui.evaluate(() => document.activeElement === document.getElementById('omnibox')), 'Ctrl+L focuses the omnibox');
    await t.g.ui.press('#omnibox', 'Escape');
    await holds(t, 'after Ctrl+L');
    const order = [];
    for (const chord of ['ctrl+tab', 'ctrl+tab', 'ctrl+shift+tab', 'ctrl+1', 'ctrl+2', 'ctrl+shift+pagedown', 'ctrl+shift+pageup']) {
      await t.press(chord);
      await sleep(150);
      await holds(t, chord);
      order.push((await t.invoke('split_state'))?.active);
    }
    assert.equal((await t.tabs()).length, 2);
    assert.ok(order.every(Boolean));
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

test('new tabs, a link opening a tab, a duplicate, history and closing others while the view is open', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    const outside = await t.open(`${t.origin}/gamma`, 'gamma');
    await t.invoke('tabs_activate', { id: t.a });
    await t.invoke('split_open', { tab: t.b });
    await viewShown(t);
    await pick(t, outside, 'tab.closeOthers');
    await viewEnded(t);
    await until(async () => (await t.tabs()).length === 1, 'only the outside tab is left');
    await holds(t, 'close others from a tab outside the view');
    assert.equal((await t.tabs())[0].id, outside);
    await t.open(`${t.origin}/delta`, 'delta');
    await t.press('ctrl+shift+t');
    await sleep(500);
    await holds(t, 'reopen closed tab with no view');
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await holds(t, 'view reopened');
    const spare = await t.open(`${t.origin}/alpha2`, 'alpha2');
    await holds(t, 'a tab created while the view is open');
    await t.press('ctrl+w');
    await holds(t, 'the new active pane closed');
    await t.press('ctrl+shift+t');
    await sleep(800);
    await holds(t, 'a closed tab restored while the view is open');
    assert.ok(spare > 0);
  } finally {
    await t.stop();
  }
});

test('new tabs, a link opening a tab, a duplicate, history and closing others from a pane', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await t.press('ctrl+t');
    await until(async () => (await t.tabs()).length === 3, 'a third tab');
    const fresh = (await t.tabs()).find((x) => x.active).id;
    await holds(t, 'Ctrl+T');
    const view = await t.invoke('split_state');
    assert.deepEqual(sortIds([view.left, view.right]), sortIds([fresh, t.b]), 'the new tab replaces the active pane');
    assert.ok((await t.tabs()).some((x) => x.id === t.a), 'the replaced tab is still there');
    await t.g.screenshot('split-review-new-tab');

    await t.press('ctrl+w');
    await viewEnded(t);
    await holds(t, 'the new tab closed with Ctrl+W');
    assert.equal((await t.tabs()).length, 2);
    await t.invoke('tabs_activate', { id: t.a });
    await t.press('ctrl+shift+s');
    await viewShown(t);

    await t.press('ctrl+h');
    await until(async () => (await t.tabs()).length === 3, 'the history tab');
    await holds(t, 'an internal page in a pane');
    await t.press('ctrl+w');
    await holds(t, 'the internal page closed');

    await t.invoke('tabs_activate', { id: t.a });
    await t.press('ctrl+shift+s');
    await viewShown(t);
    const left = await pageOf(t, 'alpha');
    await focusPane(t, t.a);
    await left.click('#blank');
    await until(async () => (await t.tabs()).length === 3, 'the link opened a tab');
    await holds(t, 'a link with target=_blank');
    const opened = await t.invoke('split_state');
    assert.ok([opened.left, opened.right].includes((await t.tabs()).find((x) => x.title === 'gamma')?.id), 'the opened page is shown');

    await pick(t, t.b, 'tab.duplicate');
    await until(async () => (await t.tabs()).length === 4, 'a duplicate');
    await holds(t, 'a duplicated tab');

    const keep = (await t.invoke('split_state')).left;
    await pick(t, keep, 'tab.closeOthers');
    await viewEnded(t);
    await until(async () => (await t.tabs()).length === 1, 'only one tab left');
    await holds(t, 'close others from a pane');
    assert.equal((await t.tabs())[0].id, keep);
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

test('bookmarks bar, window fullscreen, a pane switch closing the palette', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.invoke('test_window', { action: 'size', width: 1200, height: 750 });
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await holds(t, 'open');
    const uiHeight = async () => { const s = await t.state(); return s.webviews.find((w) => w.label === 'ui-1').height / s.scale; };
    const plain = await uiHeight();
    await t.press('ctrl+shift+b');
    await until(async () => (await uiHeight()) > plain + 20, 'bookmarks bar shown');
    await holds(t, 'bookmarks bar shown with the view');
    await t.g.screenshot('split-review-bookmarks');
    await dragBy(t, 100);
    await holds(t, 'drag with the bookmarks bar');
    await t.press('ctrl+shift+b');
    await until(async () => Math.abs((await uiHeight()) - plain) <= 1, 'bookmarks bar hidden');
    await holds(t, 'bookmarks bar hidden again');

    await t.invoke('test_window', { action: 'fullscreen' });
    await until(async () => (await t.state()).fullscreen, 'window fullscreen');
    await holds(t, 'window fullscreen');
    await t.invoke('test_window', { action: 'windowed' });
    await until(async () => !(await t.state()).fullscreen, 'windowed again');
    await holds(t, 'windowed again');

    await focusPane(t, t.b);
    await t.press('ctrl+k');
    await until(async () => (await t.state()).webviews.find((w) => w.label === 'palette-1' && w.visible), 'palette');
    await focusPane(t, t.a);
    await until(async () => !(await t.state()).webviews.find((w) => w.label === 'palette-1' && w.visible), 'the palette closes when the other pane takes the focus');
    await holds(t, 'after the palette');
  } finally {
    await t.stop();
  }
});

test('a lone tab, then a view in each of two windows that do not touch each other', { timeout: 420000 }, async () => {
  const t = await start();
  try {
    await t.invoke('tabs_close', { id: t.b });
    await until(async () => (await t.tabs()).length === 1, 'one tab');
    await t.press('ctrl+shift+s');
    const view = await viewShown(t);
    assert.equal(view.left, t.a);
    assert.equal((await t.tabs()).length, 2);
    await holds(t, 'a lone tab opens the view');
    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await t.press('ctrl+shift+s');
    await viewShown(t);
    assert.equal((await t.tabs()).length, 2, 'reopening does not add a tab again');
    await t.press('ctrl+shift+s');
    await viewEnded(t);
    await t.invoke('tabs_activate', { id: t.a });
    await t.invoke('split_open');
    await viewShown(t);
    await t.invoke('split_close');
    const second = (await t.tabs()).find((x) => x.id !== t.a).id;
    await t.invoke('tabs_close', { id: second });
    await holds(t, 'back to one tab');

    await t.invoke('split_close');
    await t.invoke('split_open');
    await viewShown(t);
    await t.press('ctrl+n');
    await until(async () => (await t.state()).windows.includes('win-2'), 'second window');
    const ui2 = await until(async () => {
      for (const p of t.g.pages().filter((q) => q.url().includes('tauri.localhost') && !q.url().includes('.html#') && !q.url().includes('split.html'))) {
        if ((await p.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === 2) return p;
      }
      return null;
    }, 'interface of the second window');
    const in2 = (command, args = {}) => ui2.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    assert.equal(await in2('split_state'), null, 'the second window starts without a view');
    await in2('split_open');
    await until(async () => (await in2('split_state'))?.shown, 'a view in the second window');
    const one = await t.invoke('split_state');
    const two = await in2('split_state');
    assert.ok(one.shown && two.shown);
    assert.equal(sortIds([one.left, one.right]).some((id) => [two.left, two.right].includes(id)), false, 'no tab is in both views');
    const labels = (await t.state()).webviews.map((w) => w.label);
    assert.ok(labels.includes('split-1') && labels.includes('split-2'), 'one divider per window');

    await in2('split_drag', { screenX: -5000, done: true });
    await until(async () => (await in2('split_state')).ratio < 0.4, 'the second window ratio moved');
    assert.equal((await t.invoke('split_state')).ratio, 0.5, 'the first window ratio did not');
    const s2 = await t.invoke('test_state', { window: 'win-2' });
    const k = s2.scale;
    const pane = (id) => s2.webviews.find((w) => w.label === `tab-${id}`).width / k;
    assert.ok(pane(two.left) >= 199 && pane(two.right) >= 199);
    await holds(t, 'first window after a drag in the second', [two.left, two.right]);

    await t.invoke('split_close');
    await viewEnded(t);
    assert.ok((await in2('split_state'))?.shown, 'closing the first view leaves the second one');
    await t.invoke('split_open');
    await viewShown(t);
    await t.invoke('test_window', { action: 'close', window: 'win-2' });
    await until(async () => !(await t.state()).windows.includes('win-2'), 'second window closed');
    await until(async () => {
      const names = (await t.state()).webviews.map((w) => w.label);
      return !names.some((l) => /-2$/.test(l) || l === `tab-${two.left}` || l === `tab-${two.right}`);
    }, 'no webview of the closed window is left');
    await holds(t, 'first window after the second closed');
    assert.equal((await t.invoke('split_state')).shown, true);
    assert.equal(t.errors.length, 0, t.errors.join('\n'));
  } finally {
    await t.stop();
  }
});

test('the find bar opened on a pane: a focus on the other pane makes it active and closes the find bar', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    await focusPane(t, t.b);
    await t.press('ctrl+f');
    await until(async () => (await t.state()).webviews.find((w) => w.label === 'find-1' && w.visible), 'find bar');
    await t.invoke('test_focus', { label: `tab-${t.a}` });
    await until(async () => !(await t.state()).webviews.find((w) => w.label === 'find-1' && w.visible), 'find closed');
    await sleep(600);
    assert.equal((await t.invoke('split_state')).active, t.a, 'the pane that took the focus is the active one');
    assert.equal(await t.invoke('test_has_focus', { label: `tab-${t.a}` }), true);
    await holds(t, 'after the find bar');
  } finally {
    await t.stop();
  }
});

test('the theme and the language changed while the view is open reach the divider, the strip and the tab menu', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+shift+s');
    await viewShown(t);
    const bar = await barPage(t);
    const theme = (page) => page.evaluate(() => document.documentElement.dataset.theme);
    const colors = () => t.g.ui.evaluate(() => [...document.getElementById('split-strip').children].map((c) => getComputedStyle(c).backgroundColor));
    const dark = await colors();
    await t.g.ui.evaluate(() => window.guppy.settings.set({ theme: 'light' }));
    await until(async () => (await theme(bar)) === 'light' && (await theme(t.g.ui)) === 'light', 'light on the divider and the interface');
    const light = await colors();
    assert.notDeepEqual(light, dark, 'the strip colors follow the theme');
    await t.g.screenshot('split-review-light');
    await t.g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr', theme: 'dark' }));
    await until(async () => (await bar.evaluate(() => document.getElementById('bar').getAttribute('aria-label'))) === FR['split.resize'], 'the divider label in French');
    await until(async () => (await theme(bar)) === 'dark', 'dark again on the divider');
    await t.g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), t.b);
    const menu = await until(async () => (await t.invoke('test_context_menu'))?.entries, 'the tab menu');
    assert.equal(menu.find((e) => e.id === 'tab.unsplit').label, FR['tabs.splitClose']);
    await t.invoke('test_context_pick', { id: 'tab.unsplit' });
    await viewEnded(t);
    await holds(t, 'after the settings');
  } finally {
    await t.stop();
  }
});

test('a sleeping tab joins the view, replaces a pane, tabs are reordered under a view', { timeout: 300000 }, async () => {
  const t = await start({ GUPPY_DISCARD_MS: '1500' });
  try {
    const c = await t.open(`${t.origin}/gamma`, 'gamma');
    const d = await t.open(`${t.origin}/delta`, 'delta');
    await t.invoke('tabs_activate', { id: t.a });
    await until(async () => (await t.tabs()).find((x) => x.id === c)?.discarded && (await t.tabs()).find((x) => x.id === d)?.discarded, 'two tabs sleep');
    await pick(t, c, 'tab.split');
    const view = await viewShown(t);
    assert.deepEqual([view.left, view.right], [t.a, c]);
    await until(async () => (await t.tabs()).find((x) => x.id === c)?.title === 'gamma' && !(await t.tabs()).find((x) => x.id === c).discarded, 'the sleeping tab woke up');
    await pageOf(t, 'gamma');
    await holds(t, 'a sleeping tab in the view');
    await t.invoke('tabs_activate', { id: d });
    await until(async () => (await t.invoke('split_state')).left === d || (await t.invoke('split_state')).right === d, 'a sleeping tab replaces the active pane');
    await pageOf(t, 'delta');
    await holds(t, 'a sleeping tab replaced a pane');
    const now = await t.invoke('split_state');
    await t.invoke('tabs_move', { id: now.left, index: 3 });
    await holds(t, 'left tab moved to the end');
    await t.invoke('tabs_move', { id: now.right, index: 0 });
    await holds(t, 'right tab moved to the start');
    assert.deepEqual(sortIds([(await t.invoke('split_state')).left, (await t.invoke('split_state')).right]), sortIds([now.left, now.right]), 'moving tabs keeps the same two panes');
    await sleep(2500);
    assert.deepEqual((await t.tabs()).filter((x) => x.inSplit).map((x) => x.discarded), [false, false]);
    await t.g.screenshot('split-review-woken');
  } finally {
    await t.stop();
  }
});

test('moving a tab of the view to an existing window ends the view and leaves both windows consistent', { timeout: 300000 }, async () => {
  const t = await start();
  try {
    await t.press('ctrl+n');
    await until(async () => (await t.state()).windows.includes('win-2'), 'second window');
    const own = (await t.tabs()).map((x) => x.id);
    const foreign = await until(async () => (await t.state()).webviews.filter((w) => /^tab-\d+$/.test(w.label) && !own.includes(Number(w.label.slice(4)))).map((w) => Number(w.label.slice(4))), 'a tab in the second window');
    await t.invoke('split_open', { tab: t.b });
    await viewShown(t);
    await t.g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), t.b);
    const menu = await until(async () => (await t.invoke('test_context_menu'))?.entries, 'the tab menu');
    const moving = menu.flatMap((e) => e.items ?? [e]).find((e) => /^tab\.moveToWindow:/.test(e.id));
    assert.ok(moving, `the menu offers the second window: ${JSON.stringify(menu.map((e) => e.id))}`);
    await t.invoke('test_context_pick', { id: moving.id });
    await viewEnded(t);
    await until(async () => (await t.tabs()).length === 1, 'the tab left the first window');
    await holds(t, 'first window after the move', [t.b, ...foreign]);
    const s = await t.state();
    assert.ok(s.webviews.some((w) => w.label === `tab-${t.b}` && w.visible), 'the moved tab is shown in the other window');
    assert.equal(s.webviews.some((w) => w.label === 'split-1'), false);
  } finally {
    await t.stop();
  }
});
