// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const PS = path.join(__dirname, '..', 'helpers', 'window-actions.ps1');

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

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const settingsDir = (settings) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ themeChosen: true, ...settings }));
  return dir;
};
const uiPage = async (g, id) => {
  for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
    if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
  }
  return null;
};
const win = (g, action, extra = {}) => {
  const args = ['-NoProfile', '-File', PS, '-ProcessId', String(g.pid), '-Action', action, ...Object.entries(extra).flatMap(([k, v]) => [`-${k}`, String(v)])];
  try { return execFileSync('powershell', args, { timeout: 20000 }).toString().trim(); } catch (e) { return 'ps-failed ' + e.message; }
};
const soft = () => {
  const bad = [];
  return { ok: (cond, text) => { if (!cond) bad.push(text); }, done: () => assert.equal(bad.length, 0, '\n' + bad.join('\n')) };
};
const isOpen = (ui, id) => invokeIn(ui, 'test_menu_is_open', { window: id });
const menuPages = (g) => g.pages().filter((p) => p.url().includes('menu.html'));
const openMenu = async (g, ui, id) => {
  await sleep(600);
  await ui.evaluate(() => document.getElementById('menu').click());
  const page = await until(async () => (await isOpen(ui, id)) && menuPages(g).at(-1), 'menu overlay open');
  await until(() => page.evaluate(() => document.querySelectorAll('[role^=menuitem]').length >= 16), 'entries drawn');
  return page;
};
const geometry = (g, window) => invokeIn(g.ui, 'test_state', window ? { window } : {});

test('bar: nothing above the tab bar, controls at the top right, double click, full screens, minimize', { timeout: 180000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en' }), language: 'en' });
  const s = soft();
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'tab');
    const st = await geometry(g);
    const ui = st.webviews.find((w) => w.label === 'ui-1');
    s.ok(ui.x === 0 && ui.y === 0, `ui webview at ${ui.x},${ui.y}`);
    s.ok(st.mainSize.width === ui.width, `ui width ${ui.width} vs window ${st.mainSize.width}`);
    const m = await g.ui.evaluate(() => {
      const rect = (id) => { const b = document.getElementById(id)?.getBoundingClientRect(); return b && { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
      const at = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.closest('[id]')?.id || e.dataset?.edge || e.className || e.tagName) : null; };
      const iw = innerWidth;
      const barTop = document.getElementById('tabbar').getBoundingClientRect().top;
      const above = [...document.body.children].filter((e) => getComputedStyle(e).position !== 'fixed' && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().top < barTop).map((e) => e.id || e.tagName);
      return {
        iw, above, first: document.body.firstElementChild.id,
        bar: rect('tabbar'), close: rect('win-close'), max: rect('win-maximize'), min: rect('win-minimize'), drag: rect('drag-zone'),
        probes: { corner: at(iw - 1, 0), cornerIn: at(iw - 4, 4), topClose: at(iw - 20, 2), topCloseLow: at(iw - 20, 6), centerClose: at(iw - 23, 18), edgeClose: at(iw - 2, 20), dragMid: at(iw / 2, 16) },
        titles: ['win-minimize', 'win-maximize', 'win-close'].map((id) => document.getElementById(id).title),
      };
    });
    s.ok(m.above.length === 0, `elements above the tab bar: ${m.above}`);
    s.ok(m.first === 'tabbar', `first body child ${m.first}`);
    s.ok(m.bar.t === 0 && m.close.t === 0, `bar top ${m.bar.t}, close top ${m.close.t}`);
    s.ok(Math.abs(m.close.r - m.iw) <= 1, `close right ${m.close.r} vs ${m.iw}`);
    s.ok(m.min.r <= m.max.l + 1 && m.max.r <= m.close.l + 1, 'order min, max, close');
    s.ok(m.drag.r <= m.min.l + 1 && m.drag.r - m.drag.l >= 48, `drag zone ${m.drag.l}..${m.drag.r}`);
    console.log('PROBES', JSON.stringify(m.probes), JSON.stringify(m.titles), 'close box', JSON.stringify(m.close));
    s.ok(m.probes.centerClose === 'win-close', `centre of the cross hits ${m.probes.centerClose}`);
    s.ok(m.probes.dragMid === 'drag-zone', `empty zone hits ${m.probes.dragMid}`);

    const before = (await geometry(g)).outer;
    await g.ui.evaluate(() => document.getElementById('drag-zone').dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 2, bubbles: true })));
    await until(async () => (await g.ui.evaluate(() => window.guppy.frame.state())).maximized, 'double click maximizes');
    const max = await geometry(g);
    s.ok(await g.ui.evaluate(() => document.getElementById('win-maximize').title) === 'Restore', 'button says Restore');
    await invokeIn(g.ui, 'test_window', { action: 'page-fullscreen' });
    await sleep(800);
    const fs1 = await geometry(g);
    console.log('PAGEFS', JSON.stringify(fs1.webviews.filter((w) => /^(ui|tab)-/.test(w.label)).map((w) => [w.label, w.x, w.y, w.width, w.height, w.visible])), JSON.stringify(fs1.outer), JSON.stringify(fs1.mainSize), 'fullscreen', fs1.fullscreen);
    await invokeIn(g.ui, 'test_window', { action: 'page-windowed' });
    await sleep(800);
    s.ok((await g.ui.evaluate(() => window.guppy.frame.state())).maximized, 'still maximized after the HTML full screen');
    const back = await geometry(g);
    s.ok(JSON.stringify(back.outer) === JSON.stringify(max.outer), `outer after page fullscreen ${JSON.stringify(back.outer)} vs ${JSON.stringify(max.outer)}`);
    await g.ui.evaluate(() => document.getElementById('drag-zone').dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 2, bubbles: true })));
    await until(async () => !(await g.ui.evaluate(() => window.guppy.frame.state())).maximized, 'second double click restores');
    await sleep(500);
    const restored = (await geometry(g)).outer;
    s.ok(JSON.stringify(restored) === JSON.stringify(before), `restored geometry ${JSON.stringify(restored)} vs ${JSON.stringify(before)}`);

    await g.ui.evaluate(() => window.guppy.frame.toggleMaximize());
    await until(async () => (await g.ui.evaluate(() => window.guppy.frame.state())).maximized, 'maximized again');
    await invokeIn(g.ui, 'test_shortcut', { chord: 'f11' });
    await until(async () => (await geometry(g)).fullscreen, 'F11 on');
    const f = await g.ui.evaluate(() => ({ close: document.getElementById('win-close').getBoundingClientRect().top, strips: [...document.querySelectorAll('.resize-edge')].map((e) => getComputedStyle(e).display) }));
    s.ok(f.close === 0 && f.strips.every((d) => d === 'none'), `fullscreen bar ${JSON.stringify(f)}`);
    await invokeIn(g.ui, 'test_shortcut', { chord: 'f11' });
    await until(async () => !(await geometry(g)).fullscreen, 'F11 off');
    await sleep(500);
    const afterF11 = await g.ui.evaluate(() => window.guppy.frame.state());
    s.ok(afterF11.maximized, `maximized kept after F11 ${JSON.stringify(afterF11)}`);
    const afterGeo = await geometry(g);
    s.ok(JSON.stringify(afterGeo.outer) === JSON.stringify(max.outer), `outer after F11 ${JSON.stringify(afterGeo.outer)} vs ${JSON.stringify(max.outer)}`);
    await g.ui.evaluate(() => window.guppy.frame.toggleMaximize());
    await until(async () => !(await g.ui.evaluate(() => window.guppy.frame.state())).maximized, 'restored');

    await g.ui.evaluate(() => window.guppy.frame.minimize());
    await sleep(800);
    console.log('MINIMIZED', win(g, 'state'));
    console.log('RESTORED', win(g, 'restore'));
    await sleep(1000);
    const r = await geometry(g);
    const ui2 = r.webviews.find((w) => w.label === 'ui-1');
    s.ok(ui2.width === r.mainSize.width && ui2.y === 0, `ui after restore ${JSON.stringify(ui2)} vs ${JSON.stringify(r.mainSize)}`);
    const tab = r.webviews.find((w) => /^tab-/.test(w.label) && w.visible);
    s.ok(tab && tab.y > 0 && tab.width === r.mainSize.width, `tab after restore ${JSON.stringify(tab)}`);
  } finally {
    await g.close();
  }
  s.done();
});

test('menu: every entry by a real click, closes after each, no orphan overlay', { timeout: 240000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en', bookmarksBar: false }), language: 'en' });
  const s = soft();
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).length === 1, 'tab');
    const click = async (id) => {
      const menu = await openMenu(g, g.ui, 1);
      await menu.locator(`[data-id=${id}]`).click();
      await until(async () => !(await isOpen(g.ui, 1)) && menuPages(g).length === 0, `${id}: menu closes`);
    };
    const waitState = async (fn) => { try { await until(fn, 'state', 8000); return true; } catch { return false; } };
    const activeUrl = async () => (await tabs()).find((t) => t.active)?.url;
    await click('newTab');
    s.ok(await waitState(async () => (await tabs()).length === 2), 'newTab adds a tab');
    for (const [id, url] of [['bookmarks', 'guppy://bookmarks'], ['history', 'guppy://history'], ['downloads', 'guppy://downloads'], ['settings', 'guppy://settings']]) {
      await click(id);
      s.ok(await waitState(async () => (await activeUrl()) === url), `${id} opens ${url} (got ${await activeUrl()})`);
    }
    await click('bookmarksBar');
    s.ok(await waitState(async () => (await invokeIn(g.ui, 'settings_get')).bookmarksBar === true), 'bar turns on');
    const label = await (async () => { const m = await openMenu(g, g.ui, 1); const t = await m.locator('[data-id=bookmarksBar] .label').textContent(); await invokeIn(g.ui, 'test_menu_close'); return t; })();
    s.ok(/hide/i.test(label), `bar entry label while shown: ${label}`);
    await until(async () => !(await isOpen(g.ui, 1)), 'closed');
    await click('bookmarksBar');
    s.ok(await waitState(async () => (await invokeIn(g.ui, 'settings_get')).bookmarksBar === false), 'bar turns off');
    await click('splitView');
    s.ok(await waitState(async () => (await invokeIn(g.ui, 'split_state'))?.shown), 'split view opens');
    await invokeIn(g.ui, 'split_close');
    await click('inspector');
    const inspector = async () => (await invokeIn(g.ui, 'test_state')).webviews.some((w) => w.label === 'devtools-1');
    s.ok(await waitState(inspector), 'inspector opens');
    await click('inspector');
    s.ok(await waitState(async () => !(await inspector())), 'inspector closes');
    await click('devtools');
    const devtools = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).some((x) => x.url.startsWith('devtools:'));
    s.ok(await waitState(devtools), 'devtools opens');
    await click('reader');
    await sleep(500);
    await click('newPrivateWindow');
    s.ok(await waitState(async () => !!(await uiPage(g, 2))), 'private window opens');
    const p = await uiPage(g, 2);
    s.ok(p && await p.evaluate(() => !document.getElementById('private-badge').hidden), 'private window shows the Private label');
    await click('newWindow');
    s.ok(await waitState(async () => !!(await uiPage(g, 3))), 'normal window opens');
    const menu = await openMenu(g, g.ui, 1);
    s.ok(await menu.evaluate(() => document.querySelectorAll('[role^=menuitem]').length) === 17, 'still 17 rows');
    await invokeIn(g.ui, 'test_menu_close');
  } finally {
    await g.close();
  }
  s.done();
});

test('menu: live theme, minimum window, two windows, window closed, minimized, moved', { timeout: 300000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en' }), language: 'en' });
  const s = soft();
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'tab');
    let menu = await openMenu(g, g.ui, 1);
    const bg = () => menu.evaluate(() => getComputedStyle(document.getElementById('menu')).backgroundColor + '|' + getComputedStyle(document.body).backgroundColor);
    const dark = await bg();
    await invokeIn(g.ui, 'settings_set', { patch: { theme: 'light' } });
    const changed = await until(async () => (await bg()) !== dark, 'theme redraws live', 4000).catch(() => false);
    console.log('THEME', dark, await bg(), 'open=', await isOpen(g.ui, 1));
    s.ok(changed, `menu keeps the old theme after a live change: ${dark}`);
    await invokeIn(g.ui, 'test_menu_close');
    await invokeIn(g.ui, 'settings_set', { patch: { theme: 'dark' } });
    await sleep(500);

    await invokeIn(g.ui, 'test_window', { action: 'size', width: 600, height: 400 });
    await sleep(800);
    menu = await openMenu(g, g.ui, 1);
    const small = await menu.evaluate(() => { const c = document.getElementById('menu'); return { sh: c.scrollHeight, ch: c.clientHeight, ih: innerHeight, iw: innerWidth }; });
    const st = await geometry(g);
    const mv = st.webviews.find((w) => w.label === 'menu-1');
    console.log('SMALL', JSON.stringify(small), JSON.stringify(mv), JSON.stringify(st.mainSize));
    s.ok(mv.x >= 0 && mv.x + mv.width <= st.mainSize.width + 1 && mv.y + mv.height <= st.mainSize.height + 1, 'menu inside the 600x400 window');
    if (small.sh > small.ch) {
      await menu.evaluate(() => document.querySelector('[data-id=newTab]').focus());
      await menu.keyboard.press('End');
      await sleep(300);
      const vis = await menu.evaluate(() => { const r = document.querySelector('[data-id=settings]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1; });
      s.ok(vis, 'End scrolls Settings into view in the short window');
    }
    if (process.env.SHOTS_DIR) await g.screenshot('m323-menu-600x400', menu);
    await invokeIn(g.ui, 'test_menu_close');
    await invokeIn(g.ui, 'test_window', { action: 'size', width: 1100, height: 700 });
    await sleep(600);

    await invokeIn(g.ui, 'test_menu_pick', { id: 'newWindow', window: 1 });
    const ui2 = await until(() => uiPage(g, 2), 'window 2');
    await sleep(1500);
    menu = await openMenu(g, g.ui, 1);
    await sleep(300);
    await ui2.evaluate(() => document.getElementById('menu').click());
    await sleep(1200);
    const o1 = await isOpen(g.ui, 1), o2 = await isOpen(g.ui, 2);
    console.log('TWO', 'w1 open', o1, 'w2 open', o2, 'overlays', menuPages(g).length);
    s.ok(menuPages(g).length === Number(o1) + Number(o2), `overlay pages ${menuPages(g).length} vs open flags ${o1}/${o2}`);
    s.ok(!(o1 && o2), `both windows show a menu at once (${o1}/${o2})`);
    if (!o2) { await sleep(500); await ui2.evaluate(() => document.getElementById('menu').click()); await sleep(1000); }
    await invokeIn(g.ui, 'test_close_window', { label: 'win-2' });
    await until(async () => !(await geometry(g)).windows.includes('win-2'), 'window 2 closed');
    await sleep(600);
    const orphan = (await geometry(g)).webviews.filter((w) => /-2$/.test(w.label)).map((w) => w.label);
    s.ok(orphan.length === 0, `webviews left of window 2: ${orphan}`);
    s.ok((await g.ui.evaluate(() => window.guppy.tabs.list())).length >= 1, 'window 1 alive');
    await invokeIn(g.ui, 'test_menu_close', { window: 1 });
    await sleep(600);

    menu = await openMenu(g, g.ui, 1);
    await g.ui.evaluate(() => window.guppy.frame.minimize());
    await sleep(1200);
    console.log('MIN', 'open after minimize', await isOpen(g.ui, 1), win(g, 'state'));
    console.log('RESTORE', win(g, 'restore'));
    await sleep(1200);
    const openAfterRestore = await isOpen(g.ui, 1);
    console.log('RESTORE2', 'open after restore', openAfterRestore, 'overlays', menuPages(g).length);
    s.ok(openAfterRestore === (menuPages(g).length > 0), 'flag and overlay agree after restore');
    await invokeIn(g.ui, 'test_menu_close');
    await sleep(600);

    menu = await openMenu(g, g.ui, 1);
    const pos0 = (await geometry(g)).webviews.find((w) => w.label === 'menu-1');
    console.log('MOVE', win(g, 'move', { Dx: 60, Dy: 40 }));
    await sleep(800);
    const pos1 = (await geometry(g)).webviews.find((w) => w.label === 'menu-1');
    const stillOpen = await isOpen(g.ui, 1);
    console.log('MOVE2', 'open', stillOpen, JSON.stringify(pos0), JSON.stringify(pos1));
    if (stillOpen) s.ok(pos1 && pos0.x === pos1.x && pos0.y === pos1.y, 'overlay keeps its place inside the moved window');
    s.ok(stillOpen === (menuPages(g).length > 0), 'flag and overlay agree after a move');
    await invokeIn(g.ui, 'test_menu_close');
    await sleep(600);
    menu = await openMenu(g, g.ui, 1);
    await menu.locator('[data-id=newTab]').click();
    s.ok(await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length >= 2, 'works after the sequence', 6000).catch(() => false), 'menu works after the sequence');
  } finally {
    await g.close();
  }
  s.done();
});

test('private window and closing by the cross: same bar, other windows survive, the last one quits', { timeout: 240000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en' }), language: 'en' });
  const s = soft();
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'tab');
    const id = await invokeIn(g.ui, 'test_private_window');
    const p = await until(() => uiPage(g, id), 'private ui');
    await sleep(1000);
    const m = await p.evaluate(() => ({ priv: document.documentElement.dataset.private, ids: ['win-minimize', 'win-maximize', 'win-close'].map((i) => !!document.getElementById(i)), close: document.getElementById('win-close').getBoundingClientRect().toJSON(), iw: innerWidth, badge: document.getElementById('private-badge').hidden, bar: getComputedStyle(document.getElementById('tabbar')).backgroundColor }));
    s.ok(m.priv === 'true' && m.ids.every(Boolean) && !m.badge && m.close.top === 0 && Math.abs(m.close.right - m.iw) <= 1, `private bar ${JSON.stringify(m)}`);
    const normalBar = await g.ui.evaluate(() => getComputedStyle(document.getElementById('tabbar')).backgroundColor);
    s.ok(normalBar !== m.bar, 'private bar has its own colour');
    await invokeIn(g.ui, 'test_window', { action: 'size', width: 600, height: 500, window: `win-${id}` });
    for (let i = 0; i < 18; i++) await p.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await sleep(1500);
    const many = await p.evaluate(() => {
      const hit = (name) => { const b = document.getElementById(name).getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e && e.closest('#' + name) !== null; };
      const r = (name) => document.getElementById(name).getBoundingClientRect().toJSON();
      return { iw: innerWidth, tabs: document.querySelectorAll('.tab').length, hit: ['win-minimize', 'win-maximize', 'win-close', 'newtab', 'menu'].map((i) => [i, hit(i)]), drag: r('drag-zone'), close: r('win-close') };
    });
    console.log('MANY', JSON.stringify(many));
    s.ok(many.hit.every(([, ok]) => ok), `controls hit with ${many.tabs} tabs at ${many.iw}px: ${JSON.stringify(many.hit)}`);
    s.ok(many.drag.width >= 48, `drag zone ${many.drag.width}`);
    await p.evaluate(() => document.getElementById('win-close').click());
    await until(async () => !(await geometry(g)).windows.some((w) => w === `win-${id}`), 'private window closed');
    s.ok((await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'window 1 intact');
    await sleep(500);
    await g.ui.evaluate(() => document.getElementById('win-close').click());
    const gone = await until(() => { try { process.kill(g.pid, 0); return false; } catch { return true; } }, 'process exits', 10000).catch(() => false);
    s.ok(gone, 'closing the last window by the cross ends the process');
  } finally {
    await g.close().catch(() => {});
  }
  s.done();
});

test('address bar: empty on home in every path, usable, restored sessions', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html').end(`<!doctype html><title>Page ${request.url}</title><body>${request.url}</body>`));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = settingsDir({ theme: 'dark', language: 'en' });
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  const s = soft();
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    const value = () => g.ui.locator('#omnibox').inputValue();
    const settle = async (want) => { try { await until(async () => (await value()) === want, 'bar', 5000); return true; } catch { return false; } };
    const go = async (text) => { const box = g.ui.locator('#omnibox'); await box.click(); await box.fill(text); await box.press('Enter'); };
    await until(async () => (await active())?.url === 'guppy://home', 'home');
    s.ok(await value() === '', 'empty at start');
    console.log('LOCK on home', JSON.stringify(await g.ui.evaluate(() => { const l = document.getElementById('lock'); return { hidden: l.hidden, state: l.dataset.state, star: document.getElementById('star').disabled, reader: document.getElementById('reader').disabled }; })));

    await go(`${base}/a`);
    s.ok(await settle(`${base}/a`), 'page a address shown');
    for (const typed of ['guppy://home', 'GUPPY://HOME', 'guppy://home/', 'guppy://home#x', 'guppy://home?x=1']) {
      await go(`${base}/a`);
      await settle(`${base}/a`);
      await go(typed);
      await sleep(1500);
      const tab = await active();
      const shown = await value();
      console.log('HOMETYPE', typed, '=> url', tab.url, 'shown', JSON.stringify(shown), 'focus', await g.ui.evaluate(() => document.activeElement.id));
      s.ok(shown === '' || tab.url !== 'guppy://home', `typed "${typed}" lands on ${tab.url} but the bar shows "${shown}"`);
    }
    await go(`${base}/b`);
    s.ok(await settle(`${base}/b`), 'b shown');
    await g.ui.locator('#home').click();
    s.ok(await settle(''), `Home button: bar shows "${await value()}"`);
    await g.ui.locator('#back').click();
    await sleep(1500);
    console.log('BACK from home', JSON.stringify(await value()), (await active()).url);
    const back = (await active()).url;
    s.ok(await value() === (/^guppy:\/\/home/.test(back) ? '' : back), 'back from home shows the address');
    await g.ui.locator('#forward').click();
    await sleep(1500);
    console.log('FORWARD to home', JSON.stringify(await value()), (await active()).url);
    s.ok((await active()).url !== 'guppy://home' || await value() === '', 'forward to home shows an empty bar');

    await g.ui.locator('#omnibox').click();
    await g.ui.locator('#omnibox').fill('draft');
    await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+t' });
    await sleep(1200);
    const a2 = await active();
    console.log('CTRL+T', a2.url, JSON.stringify(await value()), 'focus', await g.ui.evaluate(() => document.activeElement.id));
    s.ok(await value() === '' && a2.url === 'guppy://home', `new tab bar "${await value()}" url ${a2.url}`);
    s.ok(await g.ui.evaluate(() => document.activeElement.id) === 'omnibox', 'new tab focuses the address bar');
    await g.ui.locator('#newtab').click();
    await sleep(1000);
    s.ok(await value() === '', `+ button new tab bar "${await value()}"`);
    await g.ui.locator('#omnibox').fill('guppy test');
    await g.ui.locator('#omnibox').press('Enter');
    await sleep(1500);
    const search = await active();
    console.log('SEARCH', search.url);
    s.ok(/^https:\/\/duckduckgo\.com\/.*q=guppy(\+|%20)test/.test(search.url), `search url ${search.url}`);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await active()).url === 'guppy://home', 'home tab');
    await sleep(1500);
    const homePage = g.pages().filter((p) => p.url().includes('guppy.localhost/home')).at(-1);
    if (homePage) console.log('HOMEFIELD', JSON.stringify(await homePage.evaluate(() => { const q = document.querySelector('input'); return q ? { id: q.id, ph: q.placeholder } : null; })), JSON.stringify(await value()));
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    s.ok(await settle('guppy://settings'), 'settings address shown');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).filter((t) => t.url === 'guppy://home').at(-1).id);
    s.ok(await settle(''), `switch back to a home tab: "${await value()}"`);
    console.log('STAR on home', JSON.stringify(await g.ui.evaluate(() => { const b = document.getElementById('star'); return { disabled: b.disabled, pressed: b.getAttribute('aria-pressed') }; })));
    await g.ui.evaluate(([id, url]) => window.guppy.tabs.navigate(id, url), [(await active()).id, `${base}/keep`]);
    await settle(`${base}/keep`);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await active()).url === 'guppy://home', 'last tab home');
    console.log('SESSION before', JSON.stringify((await tabs()).map((t) => [t.url, t.active])));
    await g.close();
    g = await launchApp({ userDataDir: dir, language: 'en' });
    await sleep(3000);
    const after = await g.ui.evaluate(() => window.guppy.tabs.list());
    const act = after.find((t) => t.active);
    const shown = await g.ui.locator('#omnibox').inputValue();
    console.log('SESSION after', JSON.stringify(after.map((t) => [t.url, t.active])), 'shown', JSON.stringify(shown));
    s.ok(shown === (act.url === 'guppy://home' ? '' : act.url), `restored active ${act.url} but bar "${shown}"`);
    for (const t of after) {
      await g.ui.evaluate((id) => window.guppy.tabs.activate(id), t.id);
      await sleep(500);
      const v = await g.ui.locator('#omnibox').inputValue();
      s.ok(v === (t.url === 'guppy://home' ? '' : t.url), `after restore, tab ${t.url} shows "${v}"`);
    }
  } finally {
    await g.close().catch(() => {});
    server.close();
  }
  s.done();
});

test('MB-1: the extreme corner, top rows and right column of the cross close the window instead of resizing it', { timeout: 120000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en' }), language: 'en' });
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'tab');
    const hits = await g.ui.evaluate(() => {
      const at = (x, y) => document.elementFromPoint(x, y).closest('[id]')?.id || document.elementFromPoint(x, y).dataset.edge;
      return [at(innerWidth - 1, 0), at(innerWidth - 20, 2), at(innerWidth - 2, 20)];
    });
    assert.deepEqual(hits, ['win-close', 'win-close', 'win-close']);
  } finally {
    await g.close();
  }
});

test('menu: over a split view, a changing page keeps it open, another application closes it', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html').end('<!doctype html><title>t0</title><script>let n = 0; setInterval(() => { document.title = "t" + (++n); }, 100);</script><body>ticking</body>'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en', bookmarksBar: true }), language: 'en' });
  const s = soft();
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).length === 1, 'tab');
    await g.ui.evaluate((url) => window.guppy.tabs.create(url), `http://127.0.0.1:${server.address().port}/`);
    await until(async () => (await tabs()).find((t) => t.active)?.title?.startsWith('t'), 'ticking page');
    await invokeIn(g.ui, 'split_open');
    await until(async () => (await invokeIn(g.ui, 'split_state'))?.shown, 'split open');
    await sleep(800);
    let menu = await openMenu(g, g.ui, 1);
    const st = await geometry(g);
    const mv = st.webviews.find((w) => w.label === 'menu-1');
    const scale = st.scale;
    const cx = (mv.x + mv.width / 2) / scale, cy = (mv.y + mv.height / 2) / scale;
    const hit = await invokeIn(g.ui, 'test_hit', { x: cx, y: cy });
    s.ok(hit === 'menu-1', `centre of the overlay over the split view hits ${hit}`);
    await sleep(2500);
    s.ok(await isOpen(g.ui, 1), 'a page that changes its title ten times a second does not close the menu');
    const other = win(g, 'other');
    console.log('OTHER', other);
    await sleep(1500);
    const stay = await isOpen(g.ui, 1);
    console.log('OTHER2 open after another application took the foreground', stay, 'overlays', menuPages(g).length);
    if (/now-other=True/.test(other)) s.ok(!stay, 'the menu stays open after another application took the foreground');
    await invokeIn(g.ui, 'test_menu_close');
    await sleep(600);
    await invokeIn(g.ui, 'test_foreground').catch(() => {});
    menu = await openMenu(g, g.ui, 1).catch(() => null);
    s.ok(!!menu, 'the menu reopens after that');
    await invokeIn(g.ui, 'test_menu_close');
  } finally {
    await g.close();
    server.close();
  }
  s.done();
});

test('MB-2: two clicks 20 ms apart on the menu button leave no overlay behind', { timeout: 120000 }, async () => {
  const g = await launchApp({ userDataDir: settingsDir({ theme: 'dark', language: 'en' }), language: 'en' });
  try {
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).length === 1, 'tab');
    await sleep(1500);
    await g.ui.evaluate(async () => { const b = document.getElementById('menu'); b.click(); await new Promise((r) => setTimeout(r, 20)); b.click(); });
    await sleep(1500);
    const flag = await isOpen(g.ui, 1);
    const overlays = (await geometry(g)).webviews.filter((w) => /^menu-/.test(w.label)).length;
    assert.equal(overlays, Number(flag), `flag ${flag} but ${overlays} overlay webview(s)`);
  } finally {
    await g.close();
  }
});
