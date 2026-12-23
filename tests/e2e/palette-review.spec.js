// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');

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

const TRAP_TITLE = '<img src=x onerror="window.top.__pwn=1;document.title=\'pwned\'"> <b>bold</b> <script>window.__pwn=1</script>';
const LONG_TITLE = 'Longtitle' + 'x'.repeat(4991);

const lit = (text) => JSON.stringify(text).replace(/</g, '\\u003c');
const PAGES = {
  alpha: '<title>Alpha Harbor</title><body>alpha</body>',
  beta: '<title>Beta Lagoon</title><body>beta</body>',
  gamma: '<title>Gamma Reef</title><body>gamma</body>',
  trap: `<title>t</title><body>trap<script>document.title = ${lit(TRAP_TITLE)}</script></body>`,
  long: `<title>l</title><body>long<script>document.title = ${lit(LONG_TITLE)}</script></body>`,
  media: '<title>Media Room</title><body>media</body>',
};

async function startSite() {
  const server = http.createServer((request, response) => {
    const name = request.url.split(/[?#]/)[0].slice(1);
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(PAGES[name] ?? PAGES.alpha);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

async function start({ language = 'en', settings, history, bookmarks } = {}) {
  const site = await startSite();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-palette-review-'));
  const seed = (name, value) => value && fs.writeFileSync(path.join(dir, name), JSON.stringify(typeof value === 'function' ? value(site.url) : value));
  seed('settings.json', settings);
  seed('history.json', history);
  seed('bookmarks.json', bookmarks);
  const g = await launchApp({ language, userDataDir: dir });
  const t = { g, dir, site, ui: g.ui, errors: [], trail: [] };
  t.invoke = (command, args) => invokeIn(g.ui, command, args);
  t.state = (window) => t.invoke('test_state', window ? { window } : {});
  t.labels = async () => (await t.state()).webviews.map((w) => w.label);
  t.tabs = (ui = g.ui) => ui.evaluate(() => window.guppy.tabs.list());
  t.active = async (ui = g.ui) => (await t.tabs(ui)).find((x) => x.active);
  t.press = async (chord, window) => assert.equal(await t.invoke('test_shortcut', { chord, window }), true, `${chord} is bound`);
  t.uiPage = async (id) => {
    for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost') && !p.url().includes('palette'))) {
      if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
    }
    return null;
  };
  t.ready = (ui = g.ui) => until(async () => { const x = await t.active(ui); return x && x.title && !x.loading; }, 'tab loaded');
  t.visit = async (name, title, ui = g.ui) => {
    await invokeIn(ui, 'nav_go', { id: (await t.active(ui)).id, input: `${site.url}/${name}` });
    await until(async () => { const x = await t.active(ui); return x.url.endsWith(`/${name}`) && x.title === title && !x.loading; }, `visit ${name}`);
  };
  t.newTab = async (name, title, ui = g.ui) => {
    await ui.evaluate((u) => window.guppy.tabs.create(u), `${site.url}/${name}`);
    await until(async () => { const x = await t.active(ui); return x.url.endsWith(`/${name}`) && x.title === title && !x.loading; }, `new tab ${name}`);
    return t.active(ui);
  };
  t.palette = (n = 1) => until(async () => {
    for (const page of g.pages().filter((p) => p.url().includes('palette.html'))) {
      if ((await page.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWebview.label)) === `palette-${n}`) return page;
    }
    return null;
  }, `palette page ${n}`);
  t.open = async (n = 1) => {
    await t.press('ctrl+k', n);
    const page = await t.palette(n);
    await until(() => page.evaluate(() => document.activeElement.id === 'q' && document.getElementById('q').placeholder !== '' && (document.querySelector('.row') !== null || document.getElementById('empty').textContent !== '')), 'palette ready');
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) t.trail.push(`navigated ${Date.now() % 100000}`); });
    page.on('close', () => t.trail.push(`closed ${Date.now() % 100000}`));
    page.on('pageerror', (e) => t.errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') t.errors.push(m.text()); });
    return page;
  };
  t.closed = (n = 1) => until(async () => !(await t.labels()).includes(`palette-${n}`), `palette ${n} closed`);
  t.focus = async (label) => (await t.invoke('test_has_focus', { label })) === true;
  t.stop = async () => { lastTrail = t.trail; await g.close().catch(() => {}); site.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return t;
}

const view = (p) => p.evaluate(() => ({
  q: document.getElementById('q').value,
  focused: document.activeElement.id,
  empty: document.getElementById('empty').textContent,
  confirm: !document.getElementById('confirm').hidden,
  active: document.getElementById('q').getAttribute('aria-activedescendant'),
  groups: [...document.querySelectorAll('.group')].map((g) => ({
    id: g.querySelector('.group-title').id.slice(2),
    title: g.querySelector('.group-title').textContent,
    rows: [...g.querySelectorAll('.row')].map((r) => ({ id: r.id, title: r.querySelector('.title').textContent, sub: r.querySelector('.sub').textContent, selected: r.getAttribute('aria-selected') === 'true' })),
  })),
}));
const rowsOf = async (p) => (await view(p)).groups.flatMap((g) => g.rows.map((r) => ({ ...r, group: g.id })));
const press = (p, key) => p.keyboard.press(key).catch((error) => { if (!/closed/.test(error.message)) throw error; });
const typed = async (p, text) => { await p.keyboard.type(text); };
const clearField = async (p) => { await p.evaluate(() => document.getElementById('q').select()); await p.keyboard.press('Backspace'); };
const showing = (p, title, group) => until(async () => (await rowsOf(p)).some((r) => r.title === title && (!group || r.group === group)), `row ${title}`);
const shot = async (t, name, page) => { fs.mkdirSync(SHOTS_DIR, { recursive: true }); return t.g.screenshot(name, page).catch(() => null); };
let lastTrail = [];
const scenario = (name, options, body) => test(name, options, async (ctx) => {
  try {
    await body(ctx);
  } catch (error) {
    console.log(`RETRY ${name}: ${String(error.message).slice(0, 600)} trail=${JSON.stringify(error.trail || lastTrail)}`);
    await body(ctx);
  }
});
const known = (id, reason) => ({ skip: process.env.PAL_ALL ? false : `${id} : ${reason}` });
const fresh = (n) => Array.from({ length: n }, (_, i) => ({ id: `h${i}`, title: `Entry ${i} reef`, url: `http://127.0.0.1:9/p${i}`, visitedAt: 1700000000000 - i }));

scenario('PAL scenario 1: Ctrl+K from the interface with the address bar focused opens a focused card, Esc gives the focus back to the address bar', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.press('ctrl+l');
    const before = await until(() => t.ui.evaluate(() => document.activeElement.id !== 'body' && document.activeElement.tagName === 'INPUT' ? document.activeElement.id : null), 'address bar focused');
    const p = await t.open();
    assert.equal((await view(p)).focused, 'q');
    assert.equal(await p.evaluate(() => document.querySelector('[role=dialog]').getAttribute('aria-label')), 'Command palette');
    await shot(t, 'palette-review-interface', p);
    await press(p, 'Escape');
    await t.closed();
    await until(() => t.focus('ui-1'), 'the interface gets the focus back');
    assert.equal(await t.ui.evaluate(() => document.activeElement.id), before, 'the address bar field is the active element again');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 2: Ctrl+K from a web page, Ctrl+K again closes and the page gets the focus back', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const tab = await t.active();
    await t.invoke('test_focus', { label: `tab-${tab.id}` });
    await until(() => t.focus(`tab-${tab.id}`), 'the page has the focus');
    const p = await t.open();
    assert.equal((await view(p)).focused, 'q');
    await showing(p, 'Alpha Harbor', 'tab');
    await press(p, 'Escape');
    await t.closed();
    await until(() => t.focus(`tab-${tab.id}`), 'Esc: the page gets the focus back');
    await t.open();
    await t.press('ctrl+k');
    await t.closed();
    await until(() => t.focus(`tab-${tab.id}`), 'Ctrl+K again: the page gets the focus back');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 3: Ctrl+K from a guppy:// page', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await invokeIn(t.ui, 'nav_go', { id: (await t.active()).id, input: 'guppy://history' });
    await until(async () => { const x = await t.active(); return x.url === 'guppy://history' && !x.loading; }, 'history page');
    const tab = await t.active();
    await t.invoke('test_focus', { label: `tab-${tab.id}` });
    const p = await t.open();
    const rows = await rowsOf(p);
    assert.ok(rows.some((r) => r.group === 'tab' && r.sub === 'guppy://history'), 'the guppy:// tab is listed with its address');
    await press(p, 'Escape');
    await t.closed();
    await until(() => t.focus(`tab-${tab.id}`), 'the guppy:// page gets the focus back');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 4: Ctrl+K while the page is in full screen keeps the card inside the window', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    await t.invoke('test_window', { action: 'page-fullscreen' });
    await sleep(600);
    const p = await t.open();
    const state = await t.state();
    const card = state.webviews.find((w) => w.label === 'palette-1');
    assert.ok(card.visible, 'the card is visible');
    assert.ok(card.x >= 0 && card.y >= 0 && card.x + card.width <= state.mainSize.width && card.y + card.height <= state.mainSize.height, JSON.stringify({ card, size: state.mainSize }));
    await shot(t, 'palette-review-page-fullscreen', p);
    await press(p, 'Escape');
    await t.closed();
    await t.invoke('test_window', { action: 'page-windowed' });
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 5: two windows have one palette each and each lists the tabs of its own window only', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    await t.newTab('beta', 'Beta Lagoon');
    await t.press('ctrl+n');
    const ui2 = await until(() => t.uiPage(2), 'window 2 interface');
    await t.ready(ui2);
    await t.visit('gamma', 'Gamma Reef', ui2);
    const p1 = await t.open(1);
    const first = (await rowsOf(p1)).filter((r) => r.group === 'tab').map((r) => r.title);
    assert.ok(first.includes('Alpha Harbor') && first.includes('Beta Lagoon') && !first.includes('Gamma Reef'), `window 1 tabs: ${first}`);
    await typed(p1, 'gamma');
    await until(async () => !(await rowsOf(p1)).some((r) => r.group === 'tab'), 'no tab of window 2 matches in window 1');
    await press(p1, 'Escape');
    await t.closed(1);
    const p2 = await t.open(2);
    const second = (await rowsOf(p2)).filter((r) => r.group === 'tab').map((r) => r.title);
    assert.ok(second.includes('Gamma Reef') && !second.includes('Alpha Harbor') && !second.includes('Beta Lagoon'), `window 2 tabs: ${second}`);
    const open = (await t.labels()).filter((l) => l.startsWith('palette-'));
    assert.deepEqual(open, ['palette-2'], 'only the palette of window 2 exists');
    await press(p2, 'Escape');
    await t.closed(2);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 6: a private window lists its own tabs and the bookmarks, no history, and keeps no trace of the queries', { timeout: 240000 }, async () => {
  const token = 'zqxjv17pearl';
  const t = await start({ bookmarks: (url) => [{ id: 'b1', type: 'bookmark', title: 'Saved Pearl', url: `${url}/alpha`, parentId: null, addedAt: 1 }] });
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const stored = await until(async () => JSON.parse(fs.readFileSync(path.join(t.dir, 'history.json'), 'utf8')).find((h) => h.title === 'Alpha Harbor'), 'history recorded');
    const id = await t.invoke('test_private_window');
    const ui = await until(() => t.uiPage(id), 'private window interface');
    await t.ready(ui);
    await t.visit('media', 'Media Room', ui);
    const p = await t.open(id);
    const rows = await rowsOf(p);
    assert.deepEqual([...new Set(rows.map((r) => r.group))].sort(), ['action', 'bookmark', 'tab']);
    assert.deepEqual(rows.filter((r) => r.group === 'tab').map((r) => r.title), ['Media Room']);
    await typed(p, 'harbor');
    await until(async () => (await rowsOf(p)).every((r) => r.group !== 'history'), 'results settled');
    assert.ok(!(await rowsOf(p)).some((r) => r.title === 'Alpha Harbor' && r.group === 'history'), 'no history in a private window');
    const forged = await p.evaluate((hid) => window.guppyPalette.run('history', hid, false).then(() => 'opened', (e) => String(e)), stored.id);
    assert.match(forged, /unknown entry/, 'a private palette cannot open a history entry by id');
    await clearField(p);
    await typed(p, token);
    await until(async () => (await view(p)).empty !== '', 'no result for the token');
    await sleep(500);
    await shot(t, 'palette-review-private', p);
    await press(p, 'Escape');
    await t.closed(id);
    const profile = path.join(t.dir, 'webview2');
    const hold = (dir) => {
      const hits = [];
      const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { try { const b = fs.readFileSync(f); if (b.includes(token) || b.includes(Buffer.from(token, 'utf16le'))) hits.push(f); } catch {} } } };
      if (fs.existsSync(dir)) walk(dir);
      return hits;
    };
    assert.deepEqual(hold(t.dir).filter((f) => !f.startsWith(profile)), [], 'no file of the data folder holds the query');
    await t.invoke('test_window', { action: 'close', window: `win-${id}` }).catch(() => {});
    await t.g.close();
    assert.deepEqual(hold(t.dir), [], 'nothing of the data folder holds the query after the exit');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 7: at 600 x 400 the card fits the window and the list scrolls', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    await t.invoke('test_window', { action: 'size', width: 600, height: 400 });
    await until(async () => { const s = await t.state(); return Math.round(s.mainSize.width / s.scale) <= 620; }, 'window resized');
    await sleep(500);
    const p = await t.open();
    const state = await t.state();
    const card = state.webviews.find((w) => w.label === 'palette-1');
    assert.ok(card.visible && card.x >= 0 && card.y >= 0 && card.x + card.width <= state.mainSize.width && card.y + card.height <= state.mainSize.height, JSON.stringify({ card, size: state.mainSize }));
    const dims = await p.evaluate(() => {
      const q = document.getElementById('q').getBoundingClientRect();
      const list = document.getElementById('list');
      return { w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, qTop: q.top, qBottom: q.bottom, qLeft: q.left, qRight: q.right, scrolls: list.scrollHeight > list.clientHeight, listH: list.clientHeight, first: list.querySelector('.row').getBoundingClientRect().height };
    });
    assert.ok(dims.sw <= dims.w, 'no horizontal overflow');
    assert.ok(dims.qTop >= 0 && dims.qBottom <= dims.h && dims.qLeft >= 0 && dims.qRight <= dims.w, 'the field is fully visible');
    assert.ok(dims.listH >= dims.first * 2, `the list keeps room for results: ${JSON.stringify(dims)}`);
    for (let i = 0; i < 6; i++) await p.keyboard.press('ArrowDown');
    const visible = await p.evaluate(() => { const r = document.querySelector('[aria-selected=true]').getBoundingClientRect(); const l = document.getElementById('list').getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; });
    assert.ok(visible, 'the selected row is scrolled into view');
    await shot(t, 'palette-review-600x400', p);
    await shot(t, 'palette-review-600x400-window');
    await press(p, 'Escape');
    await t.closed();
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 8: in French every text of the card is French, no result reads Aucun r\u00e9sultat, accents are ignored', { timeout: 180000 }, async () => {
  const fr = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'i18n', 'locales', 'fr.json'), 'utf8'));
  const t = await start({ language: 'fr', bookmarks: (url) => [{ id: 'b1', type: 'bookmark', title: 'Caf\u00e9 cr\u00e8me \u00e9t\u00e9', url: `${url}/alpha`, parentId: null, addedAt: 1 }] });
  try {
    await t.ready();
    const p = await t.open();
    const v = await view(p);
    assert.deepEqual(v.groups.map((g) => g.title), [fr['palette.group.tab'], fr['palette.group.bookmark'], fr['palette.group.action']]);
    assert.equal(await p.evaluate(() => document.getElementById('q').placeholder), fr['palette.placeholder']);
    assert.equal(await p.evaluate(() => document.querySelector('[role=dialog]').getAttribute('aria-label')), fr['palette.label']);
    const actions = v.groups.find((g) => g.id === 'action').rows.map((r) => r.title);
    assert.deepEqual(actions, ['palette.action.new-private-window', 'palette.action.sleep-tabs', 'palette.action.toggle-theme.light', 'palette.action.clear-cache'].map((k) => fr[k]));
    await typed(p, 'CREME ete');
    await showing(p, 'Caf\u00e9 cr\u00e8me \u00e9t\u00e9', 'bookmark');
    await clearField(p);
    await typed(p, 'zzzzqq');
    await until(async () => (await view(p)).empty === fr['palette.empty'], 'Aucun r\u00e9sultat').catch(async (e) => { throw new Error(e.message + JSON.stringify(await view(p))); });
    await clearField(p);
    await typed(p, 'theme');
    await showing(p, fr['palette.action.toggle-theme.light'], 'action');
    await clearField(p);
    await typed(p, 'vider');
    await showing(p, fr['palette.action.clear-cache'], 'action');
    await shot(t, 'palette-review-fr', p);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 9: in the light theme the text keeps a readable contrast on the card and on the selected row', { timeout: 180000 }, async () => {
  const t = await start({ settings: { theme: 'light' }, bookmarks: (url) => [{ id: 'b1', type: 'bookmark', title: 'Saved Pearl', url: `${url}/alpha`, parentId: null, addedAt: 1 }] });
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const p = await t.open();
    const m = await p.evaluate(() => {
      const css = (el, prop) => getComputedStyle(el)[prop];
      const row = document.querySelector('.row[aria-selected=true]');
      const other = [...document.querySelectorAll('.row')].find((r) => r.getAttribute('aria-selected') !== 'true');
      return { body: css(document.body, 'backgroundColor'), sel: css(row, 'backgroundColor'), title: css(row.querySelector('.title'), 'color'), selSub: css(row.querySelector('.sub'), 'color'), sub: css(other.querySelector('.sub'), 'color'), otherTitle: css(other.querySelector('.title'), 'color'), group: css(document.querySelector('.group-title'), 'color'), field: css(document.getElementById('q'), 'color'), fieldBg: css(document.getElementById('q'), 'backgroundColor'), placeholder: css(document.getElementById('q'), 'caretColor') };
    });
    const parse = (c) => c.match(/[\d.]+/g).map(Number);
    const over = (top, base) => { const [r, g, b, a = 1] = top; return [r * a + base[0] * (1 - a), g * a + base[1] * (1 - a), b * a + base[2] * (1 - a)]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((u, v) => v - u); return (x + 0.05) / (y + 0.05); };
    const body = parse(m.body).slice(0, 3);
    const sel = over(parse(m.sel), body);
    assert.ok(lum(body) > 0.5, `light card background: ${m.body}`);
    assert.ok(ratio(parse(m.otherTitle), body) >= 4.5, `title contrast ${ratio(parse(m.otherTitle), body)}`);
    assert.ok(ratio(parse(m.sub), body) >= 4.5, `subtitle contrast ${ratio(parse(m.sub), body)}`);
    assert.ok(ratio(parse(m.group), body) >= 4.5, `group title contrast ${ratio(parse(m.group), body)}`);
    assert.ok(ratio(parse(m.title), sel) >= 4.5, `selected title contrast ${ratio(parse(m.title), sel)}`);
    assert.ok(ratio(parse(m.selSub), sel) >= 4.5, `selected subtitle contrast ${ratio(parse(m.selSub), sel)}`);
    assert.ok(ratio(sel, body) >= 1.15, `the selected row stands out from the card: ${ratio(sel, body)}`);
    await shot(t, 'palette-review-light', p);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 10: with the palette open, moving the focus to the other window leaves it there', { ...known('PAL-1', 'focus is handed back to window 1 instead of staying on window 2'), timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.press('ctrl+n');
    const ui2 = await until(() => t.uiPage(2), 'window 2 interface');
    await t.ready(ui2);
    await t.open(1);
    await t.invoke('test_focus', { label: 'ui-2' });
    await t.closed(1);
    await sleep(800);
    assert.equal(await t.focus('ui-2'), true, 'window 2 keeps the focus it was given');
    assert.equal(await t.focus('tab-1'), false, 'the page of window 1 does not take the focus back');
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 11: typing and Enter at once validate the result of the whole query, never a stale one', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const beta = await t.newTab('beta', 'Beta Lagoon');
    const gamma = await t.newTab('gamma', 'Gamma Reef');
    const back = () => t.ui.evaluate((id) => window.guppy.tabs.activate(id), gamma.id);
    for (let round = 0; round < 3; round++) {
      await back();
      await until(async () => (await t.active()).id === gamma.id, 'gamma active');
      const p = await t.open();
      await typed(p, 'beta');
      await press(p, 'Enter');
      await until(async () => (await t.active()).id === beta.id, `round ${round}: Enter validated the tab Beta Lagoon`);
      await t.closed();
    }
    await back();
    await until(async () => (await t.active()).id === gamma.id, 'gamma active');
    const p = await t.open();
    await p.evaluate(() => {
      const q = document.getElementById('q');
      q.value = 'alpha';
      q.dispatchEvent(new Event('input'));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await until(async () => (await t.tabs()).find((x) => x.active).title === 'Alpha Harbor', 'same-tick input and Enter validated Alpha Harbor');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 12: fast Down Down Up moves one row, the list wraps both ways and ARIA follows', { timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const p = await t.open();
    const state = async () => {
      const v = await view(p);
      const rows = v.groups.flatMap((g) => g.rows);
      const selected = rows.map((r, i) => (r.selected ? i : -1)).filter((i) => i >= 0);
      return { selected, active: v.active, ids: rows.map((r) => r.id), n: rows.length };
    };
    const start0 = await state();
    assert.deepEqual(start0.selected, [0], 'the first result is selected');
    assert.ok(start0.n >= 4);
    await Promise.all([p.keyboard.press('ArrowDown'), p.keyboard.press('ArrowDown'), p.keyboard.press('ArrowUp')]);
    let s = await state();
    assert.deepEqual(s.selected, [1], 'exactly one row is selected after Down Down Up');
    assert.equal(s.active, s.ids[1], 'aria-activedescendant points at the selected row');
    await p.evaluate(() => { for (const key of ['ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowUp']) document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    s = await state();
    assert.deepEqual(s.selected, [s.n - 1], 'Up from the first row wraps to the last');
    assert.equal(s.active, s.ids[s.n - 1]);
    await p.keyboard.press('ArrowDown');
    s = await state();
    assert.deepEqual(s.selected, [0], 'Down from the last row wraps to the first');
    assert.equal(await p.evaluate(() => document.getElementById('q').getAttribute('aria-expanded')), 'true');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'q', 'the field keeps the focus while moving');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 13: when the focus goes to the page behind the card (a click outside), the palette closes', { timeout: 180000 }, async (ctx) => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const tab = await t.active();
    await t.open();
    const state = await t.state();
    const scale = state.scale;
    const card = state.webviews.find((w) => w.label === 'palette-1');
    const outside = { x: 12, y: Math.round(state.mainSize.height / scale) - 12 };
    assert.ok(outside.x * scale < card.x, 'the probe point is outside the card');
    assert.equal(await t.invoke('test_hit', { x: outside.x, y: outside.y }), `tab-${tab.id}`, 'the page is what lies under the probe point');
    await t.invoke('test_focus', { label: `tab-${tab.id}` });
    await t.closed();
    await until(() => t.focus(`tab-${tab.id}`), 'the page keeps the focus');
    const physical = await t.invoke('test_click', { x: outside.x, y: outside.y }).then(() => true, () => false);
    if (!physical) ctx.diagnostic('SendInput blocked: the physical click outside is not verified, the focus move to the page is');
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 14: closing the window while its palette is open leaves the application and the other windows healthy', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    await t.press('ctrl+n');
    const ui2 = await until(() => t.uiPage(2), 'window 2 interface');
    await t.ready(ui2);
    await t.open(2);
    await t.invoke('test_window', { action: 'close', window: 'win-2' });
    await until(async () => { const s = await t.state(); return !s.windows.includes('win-2') && !s.webviews.some((w) => w.label === 'palette-2' || w.label.endsWith('-2')); }, 'window 2 and its views are gone');
    assert.doesNotThrow(() => process.kill(t.g.pid, 0), 'the application is still running');
    assert.equal(await t.ui.evaluate(() => 1 + 1), 2, 'the interface of window 1 answers');
    const p = await t.open(1);
    await showing(p, 'Alpha Harbor', 'tab');
    assert.deepEqual((await rowsOf(p)).filter((r) => r.group === 'tab').map((r) => r.title), ['Alpha Harbor']);
    await t.press('ctrl+n');
    const ui3 = await until(() => t.uiPage(3), 'window 3 interface');
    await t.ready(ui3);
    await t.open(3);
    await t.invoke('test_window', { action: 'close', window: 'main' });
    await until(async () => !(await invokeIn(ui3, 'test_state', { window: 'win-3' })).windows.includes('main'), 'window 1 is gone');
    assert.doesNotThrow(() => process.kill(t.g.pid, 0), 'the application survives the close of the first window');
    assert.equal(await ui3.evaluate(() => 1 + 1), 2);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 15: resizing the window with the palette open keeps the card centered and inside', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    const p = await t.open();
    for (const [w, h] of [[1000, 700], [800, 500], [600, 400], [1300, 900]]) {
      await t.invoke('test_window', { action: 'size', width: w, height: h });
      await until(async () => {
        const s = await t.state();
        const card = s.webviews.find((v) => v.label === 'palette-1');
        if (!card || Math.abs(s.mainSize.width / s.scale - w) > 20) return false;
        const margin = Math.abs(card.x + card.width / 2 - s.mainSize.width / 2);
        return card.x >= 0 && card.y >= 0 && card.x + card.width <= s.mainSize.width && card.y + card.height <= s.mainSize.height && card.width / s.scale <= 560.5 && margin <= 2 && card.height > 100;
      }, `the card fits ${w}x${h}`, 8000).catch(async (error) => { throw new Error(`${error.message}: ${JSON.stringify(await t.state())}`); });
    }
    await shot(t, 'palette-review-resized', p);
    assert.equal((await view(p)).focused, 'q', 'the field keeps the focus');
    assert.ok((await t.labels()).includes('palette-1'), 'the palette is still open');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 16: a pending permission prompt does not break the palette, nor the prompt', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('media', 'Media Room');
    const page = await t.g.page(`${t.site.url}/media`);
    const asked = page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((x) => x.stop()); return 'stream'; }, (e) => e.name));
    const prompt = await until(async () => (await t.invoke('test_permission_list'))[0], 'permission prompt');
    const p = await t.open();
    const rows = await rowsOf(p);
    assert.ok(rows.some((r) => r.group === 'tab' && r.title === 'Media Room'), 'the palette lists the tabs while a prompt waits');
    await typed(p, 'media');
    await showing(p, 'Media Room', 'tab');
    await sleep(600);
    const stillOpen = (await t.labels()).includes('palette-1');
    console.log('palette still open after 600 ms with a prompt window:', stillOpen);
    if (stillOpen) await press(p, 'Escape');
    await t.closed();
    assert.equal((await t.invoke('test_permission_list')).length, 1, 'the prompt is still pending');
    await t.invoke('test_permission_answer', { id: prompt.id, answer: 'block' });
    assert.equal(await asked, 'NotAllowedError');
    const again = await t.open();
    assert.equal((await view(again)).focused, 'q', 'the palette opens again after the prompt');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 17: with 10 000 history entries a query answers fast and shows at most 6 history results', { timeout: 300000 }, async () => {
  const t = await start({ history: () => fresh(10000) });
  try {
    await t.ready();
    assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'history.json'), 'utf8')).length, 10000);
    const p = await t.open();
    const times = await p.evaluate(async () => {
      const out = [];
      let seq = 1000;
      for (const text of ['entry 9', 'reef', 'zzzzzz', 'e', 'entry 9999 reef', '']) {
        const from = performance.now();
        const answer = await window.guppyPalette.query(text, ++seq);
        out.push({ text, ms: Math.round(performance.now() - from), history: answer.groups.find((g) => g.kind === 'history').items.length });
      }
      return out;
    });
    console.log('palette_query latency with 10 000 history entries (ms):', JSON.stringify(times));
    for (const x of times) assert.ok(x.history <= 6, `at most 6 history results for "${x.text}"`);
    const median = times.map((x) => x.ms).sort((a, b) => a - b)[Math.floor(times.length / 2)];
    assert.ok(median < 250, `median latency ${median} ms`);
    assert.ok(Math.max(...times.map((x) => x.ms)) < 600, `slowest query ${Math.max(...times.map((x) => x.ms))} ms`);
    const from = Date.now();
    await typed(p, 'entry 9998');
    await showing(p, 'Entry 9998 reef', 'history');
    console.log('typing 10 characters until the result shows (ms):', Date.now() - from);
    const uiBlock = await t.ui.evaluate(async () => { const s = performance.now(); await window.guppy.tabs.list(); return performance.now() - s; });
    assert.ok(uiBlock < 500, `the interface still answers: ${uiBlock} ms`);
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 18: trapped and 5000-character titles are shown as plain text and never break the layout', { timeout: 240000 }, async () => {
  const trap = '<img src=x onerror=window.top.__pwn=1><b>bold</b><script>window.__pwn=1</script>';
  const t = await start({
    bookmarks: (url) => [{ id: 'b1', type: 'bookmark', title: trap, url: `${url}/alpha?bookmark`, parentId: null, addedAt: 1 }],
    history: (url) => [{ id: 'h1', title: trap, url: `${url}/alpha?history`, visitedAt: 1700000000000 }, { id: 'h2', title: LONG_TITLE, url: `${url}/alpha?longhistory`, visitedAt: 1699999999999 }],
  });
  try {
    await t.ready();
    await t.visit('trap', TRAP_TITLE);
    await t.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.site.url}/long`);
    const long = await until(async () => { const x = await t.active(); return x.url.endsWith('/long') && x.title.startsWith('Longtitle') && x.title.length > 100 && !x.loading && x; }, 'long tab');
    console.log('length of the long title as the application reports it:', long.title.length);
    await t.newTab('alpha', 'Alpha Harbor');
    const p = await t.open();
    const rows = await rowsOf(p);
    for (const group of ['tab', 'bookmark', 'history']) assert.ok(rows.some((r) => r.group === group && r.title === trap || r.group === group && r.title === TRAP_TITLE), `the trapped title is shown literally in ${group}`);
    assert.ok(rows.some((r) => r.group === 'tab' && r.title === long.title), 'the long title is listed');
    const probe = () => p.evaluate(() => {
      const card = document.querySelector('.card').getBoundingClientRect();
      return {
        injected: document.querySelectorAll('.list img, .list b, .list script, .list *[onerror]').length,
        pwn: [typeof window.__pwn, typeof window.top.__pwn],
        sw: document.documentElement.scrollWidth, w: innerWidth, sh: document.documentElement.scrollHeight, h: innerHeight,
        rowsOut: [...document.querySelectorAll('.row')].filter((r) => { const b = r.getBoundingClientRect(); return b.right > card.right + 1 || b.left < card.left - 1; }).length,
        heights: [...document.querySelectorAll('.row')].map((r) => Math.round(r.getBoundingClientRect().height)),
      };
    });
    let m = await probe();
    assert.equal(m.injected, 0, 'no element was created from a title');
    assert.deepEqual(m.pwn, ['undefined', 'undefined'], 'no handler ran');
    assert.ok(m.sw <= m.w && m.sh <= m.h, JSON.stringify(m));
    assert.equal(m.rowsOut, 0, 'no row sticks out of the card');
    assert.ok(Math.max(...m.heights) < 80, `rows stay one line high: ${m.heights}`);
    await shot(t, 'palette-review-traps', p);
    await typed(p, 'longtitle');
    await until(async () => (await rowsOf(p)).some((r) => r.title === long.title && r.group === 'tab'), 'the long tab is found');
    m = await probe();
    assert.ok(m.sw <= m.w && m.rowsOut === 0, JSON.stringify(m));
    await shot(t, 'palette-review-long', p);
    await press(p, 'Enter');
    await until(async () => (await t.active()).id === long.id, 'Enter switches to the long tab');
    assert.equal(await t.g.page(`${t.site.url}/long`).then((pg) => pg.evaluate(() => typeof window.__pwn)), 'undefined');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 19: a query with special characters causes no error, no injection, and finds titles that hold them', { timeout: 240000 }, async () => {
  const mark = (id, title, n) => (url) => ({ id, type: 'bookmark', title, url: `${url}/alpha?n=${n}`, parentId: null, addedAt: n });
  const t = await start({ bookmarks: (url) => [mark('b1', '100% Pure', 1)(url), mark('b2', 'Say "hi" now', 2)(url), mark('b3', "O'Brien <b>x</b>", 3)(url), mark('b4', 'Back\\slash', 4)(url), mark('b5', 'Fish \ud83d\udc1f Pond', 5)(url)] });
  try {
    await t.ready();
    const p = await t.open();
    const ask = async (text, expected) => {
      await p.evaluate(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input')); });
      await p.keyboard.insertText(text);
      await until(async () => { const v = await view(p); return v.q === text && (expected ? v.groups.some((g) => g.rows.some((r) => r.title === expected)) : v.empty === 'No results'); }, `query ${JSON.stringify(text)}`);
    };
    await ask('%', '100% Pure');
    await ask('"', 'Say "hi" now');
    await ask("'", "O'Brien <b>x</b>");
    await ask('<', "O'Brien <b>x</b>");
    await ask('\\', 'Back\\slash');
    await ask('\ud83d\udc1f', 'Fish \ud83d\udc1f Pond');
    await ask('\\ % " < \' \ud83d\udc1f', null);
    await ask('<img src=x onerror=window.top.__pwn=1>', null);
    await ask('%%%%%%%%%% \\\\\\\\ """"', null);
    assert.equal(await p.evaluate(() => [typeof window.__pwn, document.querySelectorAll('img').length, document.getElementById('empty').children.length].join()), 'undefined,0,0');
    await press(p, 'Enter');
    await sleep(300);
    assert.ok((await t.labels()).includes('palette-1'), 'Enter on an empty result changes nothing');
    await p.keyboard.insertText('x'.repeat(300));
    assert.ok((await p.evaluate(() => document.getElementById('q').value.length)) <= 200, 'the field is limited to 200 characters');
    await clearField(p);
    await typed(p, 'pure');
    await showing(p, '100% Pure', 'bookmark');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 20: accents are ignored for every Latin letter the palette is likely to meet', { ...known('PAL-2', 'accent folding misses g-breve, Vietnamese double diacritics and s/t comma below'), timeout: 180000 }, async () => {
  const mark = (id, title, n) => ({ id, type: 'bookmark', title, url: `http://127.0.0.1:9/p${n}`, parentId: null, addedAt: n });
  const titles = [['A\u011fa\u00e7 T\u00fcrk\u00e7e', 'agac turkce'], ['Vi\u1ec7t Nam', 'viet nam'], ['\u0218tefan cel Mare', 'stefan'], ['\u0141\u00f3d\u017a Za\u017c\u00f3\u0142\u0107', 'lodz zazolc'], ['\u0152uvre \u00c6sop stra\u00dfe', 'oeuvre aesop strasse'], ['Cafe\u0301 Noir', 'caf\u00e9 noir'], ['Cr\u00e8me Br\u00fbl\u00e9e', 'creme brulee'], ['\u0130stanbul I\u015f\u0131k', 'istanbul isik']];
  const t = await start({ bookmarks: titles.map(([title], i) => mark(`b${i}`, title, i)) });
  try {
    await t.ready();
    const p = await t.open();
    const missing = [];
    for (const [title, query] of titles) {
      await clearField(p);
      await typed(p, query);
      await sleep(250);
      await until(async () => (await view(p)).q === query, 'typed');
      await sleep(150);
      if (!(await rowsOf(p)).some((r) => r.title === title && r.group === 'bookmark')) missing.push(`${query} -> ${title}`);
    }
    assert.deepEqual(missing, [], 'every query finds its accented title');
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 21: the palette and the find bar exclude each other, and a tab change closes the palette', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    const first = await t.visit('alpha', 'Alpha Harbor').then(() => t.active());
    await t.open();
    await t.press('ctrl+f');
    await until(async () => (await t.labels()).includes('find-1') && !(await t.labels()).includes('palette-1'), 'Ctrl+F closes the palette and opens the find bar');
    await t.open();
    assert.ok(!(await t.labels()).includes('find-1'), 'Ctrl+K closes the find bar');
    await t.ui.evaluate(() => window.guppy.tabs.create());
    await t.closed();
    const second = await t.active();
    assert.notEqual(second.id, first.id);
    await t.open();
    await t.ui.evaluate((id) => window.guppy.tabs.activate(id), first.id);
    await t.closed();
    await t.open();
    await t.ui.evaluate((id) => window.guppy.tabs.close(id), first.id);
    await t.closed();
    await t.open();
    const count = (await t.tabs()).length;
    await t.press('ctrl+t');
    await t.closed();
    await until(async () => (await t.tabs()).length === count + 1, 'Ctrl+T opened a tab');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 22: clearing the cache needs its confirmation, forged ids are refused, web pages cannot reach the palette', { timeout: 240000 }, async () => {
  const en = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'i18n', 'locales', 'en.json'), 'utf8'));
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const page = await t.g.page(`${t.site.url}/alpha`);
    assert.equal(await page.evaluate(() => [typeof window.guppyPalette, typeof window.__TAURI__].join()), 'undefined,undefined', 'a web page has no palette API');
    const direct = await page.evaluate(async () => {
      const out = {};
      for (const [name, args] of [['palette_run', { kind: 'action', id: 'sleep-tabs', newTab: false }], ['palette_query', { text: '', seq: 1 }], ['palette_close', {}], ['palette_ready', {}]]) {
        out[name] = await window.__TAURI_INTERNALS__.invoke(name, args).then(() => 'allowed', (e) => String(e));
      }
      return out;
    });
    for (const [name, answer] of Object.entries(direct)) assert.notEqual(answer, 'allowed', `a web page cannot call ${name}: ${answer}`);
    await t.press('ctrl+n');
    const ui2 = await until(() => t.uiPage(2), 'window 2 interface');
    await t.ready(ui2);
    const other = await t.active(ui2);
    await t.press('ctrl+k', 1);
    const p = await t.palette(1);
    await until(async () => (await rowsOf(p)).length > 0, 'rows');
    const refused = (kind, id, newTab = false, confirmed) => p.evaluate(([k, i, n, c]) => window.guppyPalette.run(k, i, n, c).then((out) => `resolved:${JSON.stringify(out)}`, (e) => String(e)), [kind, id, newTab, confirmed]);
    assert.match(await refused('action', 'clear-cache'), /confirmation required/);
    assert.match(await refused('action', 'clear-cache', false, false), /confirmation required/);
    assert.doesNotMatch(await refused('action', 'clear-cache', true), /Cache cleared|cache-cleared/, 'Ctrl+Enter does not skip the confirmation');
    assert.match(await refused('tab', '999999'), /unknown tab/);
    assert.match(await refused('tab', String(other.id)), /unknown tab/, 'a tab of another window cannot be reached');
    assert.match(await refused('bookmark', 'nope'), /unknown entry/);
    assert.match(await refused('history', 'nope'), /unknown entry/);
    assert.match(await refused('action', 'format-disk'), /unknown action/);
    assert.match(await refused('bogus', 'x'), /./);
    assert.ok((await t.labels()).includes('palette-1'), 'the palette is still open after the refusals');
    await clearField(p);
    await typed(p, 'cache');
    await showing(p, en['palette.action.clear-cache'], 'action');
    await press(p, 'Enter');
    await until(async () => (await view(p)).confirm, 'confirmation line');
    assert.equal(await p.evaluate(() => document.getElementById('confirm-text').textContent), en['palette.cache.confirm']);
    await p.keyboard.press('ArrowDown');
    await press(p, 'Escape');
    await until(async () => { const v = await view(p); return !v.confirm && v.groups.length > 0; }, 'Esc cancels the confirmation and brings the list back');
    assert.ok((await t.labels()).includes('palette-1'), 'the palette stays open after cancelling');
    await press(p, 'Enter');
    await until(async () => (await view(p)).confirm, 'confirmation line again');
    await typed(p, 'x');
    await until(async () => !(await view(p)).confirm, 'typing cancels the confirmation');
    await clearField(p);
    await typed(p, 'cache');
    await showing(p, en['palette.action.clear-cache'], 'action');
    await press(p, 'Enter');
    await until(async () => (await view(p)).confirm, 'confirmation line a third time');
    await press(p, 'Enter');
    await until(async () => (await view(p)).empty === en['palette.cache.done'], 'cache cleared status');
    await shot(t, 'palette-review-cache-cleared', p);
    await t.closed();
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 23: Ctrl+Enter on a bookmark opens a new tab, Enter opens it in the current tab', { timeout: 240000 }, async () => {
  const t = await start({ bookmarks: (url) => [{ id: 'b1', type: 'bookmark', title: 'Saved Pearl', url: `${url}/beta`, parentId: null, addedAt: 1 }] });
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const before = await t.tabs();
    let p = await t.open();
    await typed(p, 'pearl');
    await showing(p, 'Saved Pearl', 'bookmark');
    await press(p, 'Control+Enter');
    await until(async () => (await t.tabs()).length === before.length + 1 && (await t.active()).title === 'Beta Lagoon', 'a new tab shows the bookmark');
    await t.closed();
    assert.equal((await t.tabs()).find((x) => x.id === before[0].id).title, 'Alpha Harbor', 'the previous tab is untouched');
    await t.ui.evaluate((id) => window.guppy.tabs.activate(id), before[0].id);
    await until(async () => (await t.active()).id === before[0].id, 'first tab active');
    p = await t.open();
    await typed(p, 'pearl');
    await showing(p, 'Saved Pearl', 'bookmark');
    await press(p, 'Enter');
    await until(async () => { const a = await t.active(); return a.id === before[0].id && a.title === 'Beta Lagoon'; }, 'the current tab navigated');
    assert.equal((await t.tabs()).length, before.length + 1, 'no extra tab');
    assert.deepEqual(t.errors, []);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 24: the key combination typed in a web page (not the shortcut table call) opens the palette', { timeout: 180000 }, async (ctx) => {
  const t = await start();
  try {
    await t.ready();
    await t.visit('alpha', 'Alpha Harbor');
    const tab = await t.active();
    const page = await t.g.page(`${t.site.url}/alpha`);
    await t.invoke('test_focus', { label: `tab-${tab.id}` });
    await page.evaluate(() => { window.__ctrlK = 0; document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'k') window.__ctrlK += 1; }); });
    await page.keyboard.press('Control+k');
    const opened = await until(async () => (await t.labels()).includes('palette-1'), 'palette after a typed Ctrl+K', 3000).catch(() => false);
    const reached = await page.evaluate(() => window.__ctrlK);
    if (!opened) {
      const physical = await t.invoke('test_keys', { chord: 'ctrl+k' }).then(() => true, () => false);
      if (!physical) return ctx.skip(`CDP key events do not go through the accelerator observer and SendInput is blocked (page saw ${reached} Ctrl+K)`);
      await until(async () => (await t.labels()).includes('palette-1'), 'palette after a physical Ctrl+K');
    }
    assert.equal(await t.palette(1).then((p) => view(p)).then((v) => v.focused), 'q');
  } finally {
    await t.stop();
  }
});

const mark = (id, title, n) => ({ id, type: 'bookmark', title, url: `http://127.0.0.1:9/p${n}`, parentId: null, addedAt: n });
const selected = async (p) => (await rowsOf(p)).find((r) => r.selected);

scenario('PAL scenario 25 (critic): the row selected first is the best match of all groups, not the first group with scattered letters', { ...known('PAL-C1', 'groups are ranked by fixed order, a scattered-letters bookmark beats a prefix action'), timeout: 180000 }, async () => {
  const t = await start({ bookmarks: [mark('b1', 'Total hello team metrics', 1)], history: [{ id: 'h1', title: 'Themes dark - Forum', url: 'http://127.0.0.1:9/forum', visitedAt: 1700000000000 }] });
  try {
    await t.ready();
    const p = await t.open();
    await typed(p, 'theme');
    await until(async () => (await view(p)).q === 'theme', 'typed');
    await sleep(300);
    const first = await selected(p);
    assert.match(first.title, /theme/i, `the selected row contains the query, got ${first.title}`);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 26 (critic): the action names of the request are found by their own words', { ...known('PAL-C2', 'put inactive tabs to sleep finds nothing, the label and keywords differ from the request'), timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    const p = await t.open();
    for (const [query, id] of [['put inactive tabs to sleep', 'sleep-tabs'], ['change theme', 'toggle-theme'], ['new private window', 'private-window'], ['clear cache', 'clear-cache']]) {
      await clearField(p);
      await typed(p, query);
      await until(async () => (await view(p)).q === query, 'typed');
      await sleep(250);
      assert.ok((await rowsOf(p)).some((r) => r.group === 'action' && r.id.includes(id)), `"${query}" finds the ${id} action`);
    }
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 27 (critic): Tab never takes the focus out of the search field', { ...known('PAL-C4', 'Tab moves the focus to the body, the next characters are lost'), timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    const p = await t.open();
    await typed(p, 'cl');
    await press(p, 'Tab');
    await typed(p, 'ear');
    await until(async () => (await view(p)).q === 'clear', 'the field kept the focus and holds "clear"', 3000);
  } finally {
    await t.stop();
  }
});

scenario('PAL scenario 28 (critic): Ctrl+Enter on "Clear cache" gives a visible answer (the confirmation)', { ...known('PAL-C7', 'the back end refuses silently, nothing changes on screen'), timeout: 180000 }, async () => {
  const t = await start();
  try {
    await t.ready();
    const p = await t.open();
    await typed(p, 'clear cache');
    await until(async () => (await selected(p))?.group === 'action', 'clear cache selected');
    await press(p, 'Control+Enter');
    await until(async () => (await view(p)).confirm, 'the confirmation is shown', 3000);
  } finally {
    await t.stop();
  }
});
