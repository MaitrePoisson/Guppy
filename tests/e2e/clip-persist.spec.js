// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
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

const WORDS = 'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(3);
const article = (title) => `<!doctype html><title>${title}</title><body><article><h1>${title}</h1><p id="intro">${WORDS}</p><p>${WORDS}</p><p>${WORDS}</p></article></body>`;

test('pinned items survive a restart without reopening the panel, two windows share one list, and closing a window destroys its panel', { timeout: 400000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-clip-persist-'));
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end(article(request.url.startsWith('/b') ? 'Second page' : 'First page')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let g = await launchApp({ language: 'en', userDataDir: dir });
  const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const panels = () => g.pages().filter((p) => p.url().includes('clip.html'));
  const panelOf = async (label) => { for (const p of panels()) if ((await p.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWebview.label).catch(() => '')) === label) return p; return null; };
  const pills = (p) => p.locator('.pill').allTextContents();
  const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8')).map((c) => c.title);
  const pin = async (ui, site) => {
    await invokeIn(ui, 'test_context_menu');
    await site.locator('#intro').click({ button: 'right' });
    await until(async () => { const m = await invokeIn(ui, 'test_context_menu'); return m && m.entries ? m : null; }, 'a menu was requested');
    assert.equal(await invokeIn(ui, 'test_context_pick', { id: 'clip.pinPage' }), true);
  };
  const labels = async () => (await invokeIn(g.ui, 'test_state')).webviews.map((w) => w.label);
  try {
    const tabs = (ui) => ui.evaluate(() => window.guppy.tabs.list());
    const first = await until(async () => (await tabs(g.ui)).find((t) => t.active), 'first tab');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first.id, `${base}/a`]);
    await until(async () => (await tabs(g.ui)).find((t) => t.title === 'First page' && !t.loading), 'first page');
    await pin(g.ui, g.pages().filter((p) => p.url() === `${base}/a`).at(-1));
    const one = await until(async () => { const p = await panelOf('clip-1'); return p && (await pills(p)).length === 1 && p; }, 'the first panel lists the item');
    assert.deepEqual(stored(), ['First page']);

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/b`);
    const second = await until(async () => (await tabs(g.ui)).find((t) => t.title === 'Second page' && !t.loading), 'second page');
    await g.ui.evaluate(([id, x, y]) => window.guppy.tabs.detach(id, x, y), [second.id, 200, 150]);
    const ui2 = await until(async () => {
      for (const p of g.pages().filter((q) => q.url().includes('tauri.localhost'))) if ((await invokeIn(p, 'window_id')) === 2) return p;
      return null;
    }, 'second window');
    await until(async () => (await tabs(ui2)).find((t) => t.id === second.id && t.active && !t.loading), 'tab alive in the second window');
    assert.equal(await panelOf('clip-2'), null, 'a new window has no panel until asked');
    await invokeIn(g.ui, 'test_clip_panel', { window: 2, open: true });
    const two = await until(() => panelOf('clip-2'), 'the second panel');
    await until(async () => (await pills(two)).length === 1, 'the second panel shows the shared item');

    await pin(ui2, g.pages().filter((p) => p.url() === `${base}/b`).at(-1));
    await until(async () => (await pills(two)).length === 2 && (await pills(one)).length === 2, 'both panels got clip:changed');
    assert.deepEqual(await pills(one), ['Second page', 'First page']);
    assert.deepEqual(await pills(two), ['Second page', 'First page']);

    await invokeIn(g.ui, 'test_window', { action: 'close', window: 'win-2' });
    await until(async () => (await labels()).every((l) => !l.endsWith('-2')), 'window 2 closed with its panel');
    assert.equal(await panelOf('clip-2'), null, 'closing a window destroys its panel');
    assert.ok((await labels()).includes('clip-1'), 'the other window keeps its panel');

    await g.close();
    g = await launchApp({ language: 'en', userDataDir: dir });
    await until(async () => (await labels()).includes('main') || (await labels()).length > 0, 'restarted');
    await sleep(1500);
    assert.ok(!(await labels()).includes('clip-1'), 'the panel does not reopen by itself');
    assert.deepEqual(panels(), []);
    assert.deepEqual(stored(), ['Second page', 'First page'], 'the file kept both items');
    await invokeIn(g.ui, 'test_clip_panel', { window: 1, open: true });
    const back = await until(() => panelOf('clip-1'), 'the panel opens on request');
    await until(async () => (await pills(back)).length === 2, 'the panel shows the saved items');
    assert.deepEqual(await pills(back), ['Second page', 'First page']);
  } finally {
    await g.close().catch(() => {});
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
