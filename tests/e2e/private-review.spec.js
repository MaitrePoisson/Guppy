// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { launchRaw, attach } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');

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

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const rawInvoke = (page, command, args = {}) => page.evaluate(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`);
const profiles = (dir) => { try { return fs.readdirSync(path.join(dir, 'webview2', 'EBWebView')).filter((n) => /^(WV2Profile_|Removed|TauriRemovedProfile_)/i.test(n)); } catch { return []; } };

test('a private profile folder does not come back when the application starts again', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-profile-'));
  let g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const id = await invokeIn(g.ui, 'test_private_window');
    await until(async () => profiles(dir).length === 1, 'the private profile folder exists');
    await invokeIn(g.ui, 'test_window', { action: 'close', window: `win-${id}` });
    await sleep(2000);
    await g.close();
    await until(async () => profiles(dir).length === 0, 'the folder is gone after the exit');
    g = await launchApp({ language: 'en', userDataDir: dir });
    await sleep(4000);
    assert.deepEqual(profiles(dir), [], 'no private profile folder after the next start');
    await g.close();
    const state = fs.readFileSync(path.join(dir, 'webview2', 'EBWebView', 'Local State'), 'utf8');
    assert.ok(!state.includes('WV2Profile_6770'), 'the browser state does not remember a private profile');
  } finally {
    await g.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function privateWindow(g) {
  const id = await g.invoke('test_private_window');
  return until(async () => {
    const targets = (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).filter((t) => t.type === 'page' && t.url.includes('tauri.localhost'));
    for (const target of targets) {
      const page = await attach(target);
      if ((await rawInvoke(page, 'window_id').catch(() => null)) === id) return page;
      page.socket.close();
    }
    return null;
  }, 'private window interface');
}

async function goIn(page, url) {
  const tab = await until(async () => { const t = (await page.evaluate('window.guppy.tabs.list()').catch(() => [])).find((x) => x.active); return t && !t.loading && t; }, 'tab ready');
  await rawInvoke(page, 'nav_go', { id: tab.id, input: url });
}

test('quitting with a private download in progress leaves no partial file, as closing its window does', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 40, interval: 250 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-quit-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  try {
    const ui = await privateWindow(g);
    await goIn(ui, `${srv.url}/other.bin`);
    const file = path.join(folder, 'other.bin');
    await until(() => fs.existsSync(file) && fs.statSync(file).size > 0, 'the private download started');
    await g.invoke('test_quit').catch(() => {});
    await sleep(5000);
    assert.deepEqual(fs.readdirSync(folder), [], 'nothing is left in the downloads folder');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('the title of a private window follows the language of the application', { timeout: 120000 }, async () => {
  const g = await launchApp({ language: 'fr' });
  try {
    const id = await invokeIn(g.ui, 'test_private_window');
    await sleep(2000);
    const { title } = await invokeIn(g.ui, 'test_state', { window: `win-${id}` });
    assert.ok(!title.includes('Private browsing'), title);
  } finally {
    await g.close();
  }
});

test('a bookmark added from a private window is saved and shown to the normal windows, as the private page announces', { timeout: 120000 }, async () => {
  const srv = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Marked</title><p>marked</p>'); });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/marked`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-bookmark-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const id = await invokeIn(g.ui, 'test_private_window');
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
      return null;
    }, 'private window interface');
    const tab = await until(async () => { const t = (await ui.evaluate(() => window.guppy.tabs.list()).catch(() => [])).find((x) => x.active); return t && !t.loading && t; }, 'tab ready');
    await invokeIn(ui, 'nav_go', { id: tab.id, input: url });
    await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).some((t) => t.url === url && !t.loading), 'page loaded');
    assert.equal(await invokeIn(ui, 'bookmarks_toggle'), true);
    const shown = JSON.stringify(await invokeIn(g.ui, 'bookmarks_list'));
    assert.ok(shown.includes('/marked'), 'the normal window lists the bookmark');
    await until(async () => fs.existsSync(path.join(dir, 'bookmarks.json')) && fs.readFileSync(path.join(dir, 'bookmarks.json'), 'utf8').includes('/marked'), 'bookmarks.json written');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
