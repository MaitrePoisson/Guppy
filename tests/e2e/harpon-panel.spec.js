// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SHOTS = process.env.GUPPY_SHOTS_DIR || path.join(__dirname, '..', '..', 'test-output', 'screenshots');

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await Promise.resolve().then(fn).catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const ps = (command) => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + command], { encoding: 'utf8' });
const clipboard = () => ps('Get-Clipboard -Raw').replace(/\r\n/g, '\n');

const WORDS = (word) => `${word} The survey volunteers walked the quay at dawn and counted every plant they could find. `.repeat(3);
const article = (title) => `<!doctype html><title>${title}</title><body style="margin:0;background:#cde"><article><h1>${title}</h1><p id="intro">${WORDS(title)}</p><p>${WORDS(title)}</p><p>${WORDS(title)}</p><a id=l href="/c">next</a></article></body>`;
const TITLES = { '/a': 'Harbour notes', '/b': 'Estuary notes', '/c': 'Dune notes', '/p': 'Private notes' };

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

test('the pinned panel stays above every page, is captured on screen, moves, resizes, collapses, copies and unpins, and is found again after a restart; a private pin never reaches the disk', { timeout: 480000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-harpon-panel-'));
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end(article(TITLES[request.url.split(/[#?]/)[0]] ?? TITLES['/a'])));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let g = await launchApp({ language: 'en', userDataDir: dir });
  const invoke = (command, args = {}) => invokeIn(g.ui, command, args);
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const byTitle = async (title) => (await tabs()).find((t) => t.title === title && !t.loading);
  const panelOf = async (label) => { for (const p of g.pages().filter((q) => q.url().includes('clip.html'))) if ((await p.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWebview.label).catch(() => '')) === label) return p; return null; };
  const geometry = async (label) => { const state = await invoke('test_state'); return { state, view: state.webviews.find((w) => w.label === label) }; };
  const above = async (label, why) => {
    const { state, view } = await geometry(label);
    assert.ok(view, `${label} exists ${why}`);
    assert.equal(await invoke('test_hit', { x: (view.x + view.width / 2) / state.scale, y: (view.y + view.height / 2) / state.scale }), label, why);
    return { state, view };
  };
  const pin = async (ui, route, window = 1) => {
    const site = await until(() => g.pages().filter((q) => q.url() === base + route).at(-1), 'page ' + route);
    for (let attempt = 0; attempt < 3; attempt++) {
      await invokeIn(ui, 'test_context_menu');
      await site.locator('#intro').click({ button: 'right' });
      const menu = await until(async () => { const m = await invokeIn(ui, 'test_context_menu'); return m && m.entries ? m : null; }, 'a menu was requested', 4000).catch(() => null);
      if (menu) return assert.equal(await invokeIn(ui, 'test_context_pick', { id: 'clip.pinPage' }), true, 'window ' + window);
    }
    throw new Error('no menu on ' + route);
  };
  const shotOfScreen = async (name, view, state, fallback) => {
    const { outer, mainSize } = state;
    const inset = (outer.width - mainSize.width) / 2;
    const left = outer.x + inset + view.x;
    const top = outer.y + (outer.height - mainSize.height) - inset + view.y;
    const file = path.join(SHOTS, name);
    fs.mkdirSync(SHOTS, { recursive: true });
    try {
      ps(`$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Drawing; $b = New-Object Drawing.Bitmap(${view.width}, ${view.height}); $c = [Drawing.Graphics]::FromImage($b); $c.CopyFromScreen(${Math.round(left)}, ${Math.round(top)}, 0, 0, $b.Size); $b.Save('${file.replace(/'/g, "''")}'); $c.Dispose(); $b.Dispose()`);
    } catch {
      await fallback.screenshot({ path: file });
    }
    return file;
  };
  const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8')).map((c) => c.title);
  try {
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${base}/a`]);
    await until(() => byTitle(TITLES['/a']), 'page A');
    await pin(g.ui, '/a');
    const panel = await until(async () => { const p = await panelOf('clip-1'); return p && (await p.locator('.pill').count()) === 1 && p; }, 'the panel lists the first item');
    await above('clip-1', 'right after pinning');

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/b`);
    const b = await until(() => byTitle(TITLES['/b']), 'page B');
    await above('clip-1', 'after a tab is created');
    await invoke('tabs_activate', { id: first });
    await above('clip-1', 'after a tab is activated');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${base}/c`]);
    await until(() => byTitle(TITLES['/c']), 'page C');
    await above('clip-1', 'after a navigation');
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), b.id);
    await until(async () => !(await tabs()).some((t) => t.id === b.id), 'tab B closed');
    const { state, view } = await above('clip-1', 'after a tab is closed');

    await sleep(500);
    const shot = await shotOfScreen('harpon-panel-screen.png', view, state, panel);
    assert.ok(fs.statSync(shot).size > 1000, 'the panel zone was captured from the screen');

    const get = () => panel.evaluate(() => window.guppyClip.get());
    const settle = (check, label) => until(async () => { const s = await get(); return check(s) && s; }, label);
    const start = await get();
    await panel.evaluate(() => window.guppyClip.move(120, 90));
    await settle((s) => s.x === 120 && s.y === 90, 'moved');
    await above('clip-1', 'after moving');
    await panel.evaluate(([w, h]) => window.guppyClip.resize(w, h), [start.width + 60, start.height + 40]);
    await settle((s) => s.width === start.width + 60 && s.height === start.height + 40, 'resized');
    await above('clip-1', 'after resizing');
    await panel.locator('#collapse').click();
    await settle((s) => s.collapsed, 'collapsed');
    await panel.locator('#collapse').click();
    await settle((s) => !s.collapsed, 'expanded');

    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${base}/b`]);
    await until(() => byTitle(TITLES['/b']), 'page B in the first tab');
    await pin(g.ui, '/b');
    await until(async () => (await panel.locator('.pill').count()) === 2, 'two items listed');
    assert.deepEqual(await panel.locator('.pill').allTextContents(), [TITLES['/b'], TITLES['/a']]);

    await panel.locator('.pill', { hasText: TITLES['/a'] }).click();
    await panel.locator('#copy').click();
    await until(async () => { const text = clipboard(); return text.includes(TITLES['/a']) && !text.includes(TITLES['/b']); }, 'the first item is on the clipboard');
    await panel.locator('.pill', { hasText: TITLES['/b'] }).click();
    await panel.locator('#unpin').click();
    await until(async () => (await panel.locator('.pill').count()) === 1, 'the second item is gone');
    assert.deepEqual(stored(), [TITLES['/a']]);
    await panel.locator('.pill').first().click();
    await sleep(300);
    await shotOfScreen('harpon-panel-pinned.png', (await geometry('clip-1')).view, (await geometry('clip-1')).state, panel);

    await g.close();
    g = await launchApp({ language: 'en', userDataDir: dir });
    await sleep(1500);
    assert.deepEqual(stored(), [TITLES['/a']], 'the item survived the restart');
    await invoke('test_clip_panel', { window: 1, open: true });
    const back = await until(() => panelOf('clip-1'), 'the panel opens again');
    await until(async () => (await back.locator('.pill').allTextContents()).join() === TITLES['/a'], 'the saved item is shown');
    await above('clip-1', 'after the restart');

    const before = fs.readFileSync(path.join(dir, 'clips.json'), 'utf8');
    const id = await invoke('test_private_window');
    const ui = await until(async () => {
      for (const p of g.pages().filter((q) => q.url().includes('tauri.localhost'))) if ((await invokeIn(p, 'window_id').catch(() => null)) === id) return p;
      return null;
    }, 'private window');
    const tab = await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active && !t.loading), 'private tab');
    await invokeIn(ui, 'nav_go', { id: tab.id, input: `${base}/p` });
    await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.title === TITLES['/p'] && !t.loading), 'private page');
    await pin(ui, '/p', id);
    const secret = await until(() => panelOf('clip-' + id), 'the private panel');
    await until(async () => (await secret.locator('.pill').allTextContents()).join() === TITLES['/p'], 'the private panel lists its own item only');
    assert.equal(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8'), before, 'clips.json is untouched by the private pin');
    assert.deepEqual(await back.locator('.pill').allTextContents(), [TITLES['/a']], 'the normal panel does not show it');
  } finally {
    await g.close().catch(() => {});
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
