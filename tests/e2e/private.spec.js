// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launchApp } = require('../helpers/launch');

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

function serve() {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Page ${request.url.slice(1)}</title><h1>${request.url}</h1>`);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, close: () => server.closeAllConnections() || server.close() })));
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });

test('a private window has its own interface and tabs in a profile apart from the normal one', { timeout: 120000 }, async () => {
  const srv = await serve();
  const g = await launchApp({ language: 'en' });
  try {
    const state = (window) => invokeIn(g.ui, 'test_state', window ? { window } : {});
    const tab = async (page) => (await page.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const loaded = (page, url) => until(async () => { const t = await tab(page).catch(() => null); return t && t.url === url && !t.loading; }, `${url} loaded`);
    await until(async () => { const t = await tab(g.ui); return t && !t.loading; }, 'first tab');
    await invokeIn(g.ui, 'nav_go', { id: (await tab(g.ui)).id, input: `${srv.url}/normal` });
    await loaded(g.ui, `${srv.url}/normal`);
    const normalPage = await until(() => g.pages().find((p) => p.url() === `${srv.url}/normal`), 'normal page');
    await normalPage.evaluate(() => localStorage.setItem('mark', 'from-normal'));
    assert.equal((await state()).private, false);

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    assert.equal((await state('win-2')).private, true);
    assert.equal((await state()).private, false);
    await until(async () => { const t = await tab(ui).catch(() => null); return t && !t.loading; }, 'private first tab');

    await invokeIn(ui, 'nav_go', { id: (await tab(ui)).id, input: `${srv.url}/private` });
    await loaded(ui, `${srv.url}/private`);
    const privatePage = await until(() => g.pages().find((p) => p.url() === `${srv.url}/private`), 'private page');
    assert.equal(await privatePage.evaluate(() => localStorage.getItem('mark')), null, 'a private tab does not see the normal storage');
    await privatePage.evaluate(() => localStorage.setItem('mark', 'from-private'));
    assert.equal(await normalPage.evaluate(() => localStorage.getItem('mark')), 'from-normal', 'a private tab does not write the normal storage');
  } finally {
    await g.close();
    srv.close();
  }
});

const profilesRoot = (dir) => path.join(dir, 'webview2', 'EBWebView');
const names = (dir) => { try { return fs.readdirSync(profilesRoot(dir)); } catch { return []; } };
const leftovers = (dir) => names(dir).filter((n) => /^(WV2Profile_67705076|Removed|TauriRemovedProfile_)/i.test(n));

test('private profiles left by a crash are swept at start and none stays after closing and quitting', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-'));
  const root = profilesRoot(dir);
  const normal = 'WV2Profile_00112233445566778899aabbccddeeff';
  for (const name of ['WV2Profile_67705076deadbeef0011223344556677', 'Removed4242', normal]) {
    fs.mkdirSync(path.join(root, name), { recursive: true });
    fs.writeFileSync(path.join(root, name, 'Cookies'), 'x');
  }
  const srv = await serve();
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    assert.deepEqual(leftovers(dir), [], 'the leftovers of a crash are gone before the first window');
    assert.ok(fs.existsSync(path.join(root, normal, 'Cookies')), 'a normal profile is never swept');
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    const first = await until(async () => (await ui.evaluate(() => window.guppy.tabs.list()).catch(() => []))[0], 'private tab');
    await invokeIn(ui, 'nav_go', { id: first.id, input: `${srv.url}/secret-page` });
    await until(() => g.pages().find((p) => p.url() === `${srv.url}/secret-page`), 'private page');
    assert.ok(leftovers(dir).length >= 1, 'an open private window has a profile');
    await invokeIn(g.ui, 'test_window', { action: 'close', window: 'win-2' });
    await until(async () => (await invokeIn(g.ui, 'test_state')).webviews.every((w) => !w.label.endsWith('-2')) , 'private window closed');
  } finally {
    await g.close();
    srv.close();
  }
  await until(() => leftovers(dir).length === 0, 'no private profile left after the application quit', 15000);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a private visit never reaches the history and the session is written from the normal window', { timeout: 180000 }, async () => {
  const srv = await serve();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-hist-'));
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).urls || []; } catch { return []; } };
  const g = await launchApp({ language: 'en', userDataDir: dir, env: { GUPPY_SESSION_MS: '300' } });
  try {
    const active = async (page) => (await page.evaluate(() => window.guppy.tabs.list()).catch(() => [])).find((t) => t.active);
    const go = async (page, url) => {
      const tab = await until(async () => { const t = await active(page); return t && !t.loading && t; }, 'tab ready');
      await invokeIn(page, 'nav_go', { id: tab.id, input: url });
      await until(async () => { const t = await active(page); return t && t.url === url && !t.loading; }, `${url} loaded`);
    };
    await go(g.ui, `${srv.url}/normal-visit`);
    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const ui = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await go(ui, `${srv.url}/private-visit`);
    await until(() => saved().includes(`${srv.url}/normal-visit`), 'the session comes from the normal window');
    await sleep(1000);
    assert.ok(!saved().some((u) => u.includes('private-visit')), 'no private tab in the session');
    const urls = (await invokeIn(g.ui, 'history_list', {})).map((e) => e.url);
    assert.ok(urls.includes(`${srv.url}/normal-visit`), 'positive control: the normal visit is in the history');
    assert.ok(!urls.some((u) => u.includes('private-visit')), 'the private visit is not in the history');
    assert.ok(!fs.readFileSync(path.join(dir, 'history.json'), 'utf8').includes('private-visit'), 'nor on disk');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
