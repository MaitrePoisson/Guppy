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
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('full journey: three sites, bookmark, history, settings, French, sleep, relaunch and restore', { timeout: 360000 }, async () => {
  const srv = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    if (request.url === '/popup') return response.end('<title>Popup</title><a id="blank" target="_blank" href="/b">open</a>');
    response.end(`<title>Page ${request.url.slice(1)}</title>${request.url}`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-journey-'));
  let g = await launchApp({ userDataDir: dir, language: 'en', env: { GUPPY_DISCARD_MS: '2500' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const at = (url, title) => until(async () => { const t = await act(); return t?.url === url && (!title || t.title === title) && !t.loading; }, 'tab on ' + url);
    const type = async (text) => { const o = g.ui.locator('#omnibox'); await o.click(); await o.fill(text); await o.press('Enter'); };
    const star = () => g.ui.locator('#star');
    const starOn = async () => (await star().getAttribute('aria-pressed')) === 'true';
    const inPage = async (part, code) => (await g.page(part)).evaluate(code);

    await until(async () => (await act())?.title === 'Home', 'home');
    assert.equal((await tabs()).length, 1);

    await type(`${base}/a`);
    await at(`${base}/a`, 'Page a');
    await g.ui.locator('#newtab').click();
    await until(async () => (await tabs()).length === 2 && (await act()).title === 'Home', 'second tab');
    await type(`${base}/b`);
    await at(`${base}/b`, 'Page b');
    await type(`${base}/c`);
    await at(`${base}/c`, 'Page c');
    await g.ui.locator('#back').click();
    await at(`${base}/b`);
    await g.ui.locator('#forward').click();
    await at(`${base}/c`);

    await g.ui.locator('.tab').first().click();
    await at(`${base}/a`);
    await star().click();
    await until(starOn, 'star on');

    await type('guppy://history');
    await until(async () => (await act()).title === 'History', 'history page');
    await until(async () => inPage('guppy.localhost/history', 'document.querySelectorAll(".hist").length >= 3'), 'history: a, b, c');
    const urls = await inPage('guppy.localhost/history', '[...document.querySelectorAll(".hist .open")].map((e) => e.href || e.textContent)');
    for (const p of ['/a', '/b', '/c']) assert.ok(urls.join('\n').includes(p), 'history contains ' + p);

    await type('guppy://settings');
    await until(async () => (await act()).title === 'Settings', 'settings page');
    await inPage('guppy.localhost/settings', '(() => { const l = document.getElementById("language"); l.value = "fr"; l.dispatchEvent(new Event("change")); })()');
    await until(async () => (await act()).title === 'Param\u00e8tres', 'language fr applied live');

    await until(async () => (await tabs()).some((t) => t.discarded), 'an inactive tab is put to sleep', 30000);
    await g.screenshot('tauri-m92-journey');
    await g.ui.locator('.tab').nth(1).click();
    await until(async () => { const t = await act(); return t.url === `${base}/c` && !t.discarded && t.title === 'Page c'; }, 'sleeping tab wakes on the same page');
    await g.ui.evaluate(() => window.guppy.settings.set({ discardAfterMinutes: 0 }));
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const at = (url) => until(async () => { const t = await act(); return t?.url === url && !t.loading; }, 'tab on ' + url);
    const type = async (text) => { const o = g.ui.locator('#omnibox'); await o.click(); await o.fill(text); await o.press('Enter'); };
    const starOn = async () => (await g.ui.locator('#star').getAttribute('aria-pressed')) === 'true';

    await until(async () => {
      const urls = (await tabs()).map((t) => t.url);
      return urls.includes(`${base}/c`) && urls.includes('guppy://settings');
    }, 'tabs restored');
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).language, 'fr');
    assert.deepEqual((await g.ui.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url), [`${base}/a`]);
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.ok(JSON.stringify(history).includes(`${base}/b`), 'history persisted');

    await type('guppy://history');
    await until(async () => (await act()).title === 'Historique', 'history page in French');
    await type(`${base}/a`);
    await at(`${base}/a`);
    await until(starOn, 'star on after relaunch');

    await type(`${base}/popup`);
    await until(async () => (await act())?.title === 'Popup', 'popup page');
    const before = (await tabs()).length;
    const page = await g.page(`${base}/popup`);
    await page.evaluate('document.getElementById("blank").click()');
    await until(async () => (await tabs()).length === before + 1, 'target=_blank opens a tab');
    await at(`${base}/b`);
    assert.equal((await g.browser.contexts().flatMap((c) => c.pages()).filter((p) => p.url().includes('tauri.localhost'))).length, 1);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('advanced journey: shortcuts, find, download, bookmarks bar, import and export, authentication', { timeout: 420000 }, async () => {
  const { launchRaw } = require('../helpers/raw-cdp');
  const { startSlowServer } = require('../helpers/slow-server');
  const { startAuthServer } = require('../helpers/auth-server');
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-adv-'));
  const dialogFile = path.join(files, 'dialog.json');
  const exported = path.join(files, 'export.html');
  const downloads = path.join(files, 'downloads');
  fs.mkdirSync(downloads);
  const web = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Word ${request.url.slice(1)}</title><p>guppy one</p><p>guppy two</p><p>guppy three</p>`);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${web.address().port}`;
  const files_srv = await startSlowServer({ size: 64 * 1024, chunks: 4, interval: 50 });
  const secure = await startAuthServer();
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: downloads, GUPPY_E2E_DIALOG_FILE: dialogFile } });
  try {
    const invoke = (command, args) => g.invoke(command, args);
    const tabs = () => g.evaluate('window.guppy.tabs.list()');
    const act = async () => (await tabs()).find((t) => t.active);
    const press = async (chord) => assert.equal(await invoke('test_shortcut', { chord }), true, `${chord} is bound`);
    const go = async (url) => g.evaluate(`window.guppy.tabs.navigate(${(await act()).id}, ${JSON.stringify(url)})`);
    const at = (title) => until(async () => { const t = await act(); return t?.title === title && !t.loading; }, 'page ' + title);
    await until(async () => (await act())?.title === 'Home', 'home');

    await go(`${base}/a`);
    await at('Word a');
    await press('ctrl+t');
    await until(async () => (await tabs()).length === 2 && (await act()).title === 'Home', 'Ctrl+T opens a tab');
    await press('ctrl+w');
    await until(async () => (await tabs()).length === 1, 'Ctrl+W closes it');
    await press('ctrl+shift+t');
    await until(async () => (await tabs()).length === 2, 'Ctrl+Shift+T reopens it');
    await press('ctrl+1');
    await at('Word a');

    await sleep(600);
    await press('ctrl+f');
    const bar = await g.page('find.html');
    await until(() => bar.evaluate('document.activeElement.id === "q" && document.querySelector("[data-i18n-placeholder]").placeholder !== ""'), 'find field focused');
    await bar.send('Input.insertText', { text: 'guppy' });
    await until(async () => (await bar.evaluate('document.getElementById("count").textContent')) === '1 of 3', 'find counts three matches').catch(async (e) => { throw new Error(e.message + ' shows ' + await bar.evaluate('document.getElementById("count").textContent + "|" + document.getElementById("q").value')); });
    await bar.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await bar.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(async () => { const targets = await (await fetch(`http://127.0.0.1:${g.port}/json`)).json(); return !targets.some((t) => t.url.includes('find.html')); }, 'Escape closes the bar');

    await go(`${files_srv.url}/fast.txt`);
    const done = await until(async () => { const list = await invoke('test_downloads'); return list.find((d) => d.name === 'fast.txt' && d.state === 'completed'); }, 'download completed');
    assert.equal(fs.readFileSync(path.join(downloads, 'fast.txt'), 'utf8'), 'hello');
    assert.equal(done.receivedBytes, 5);
    assert.equal((await act()).title, 'Word a', 'the tab stays on its page');

    await go(`${secure.url}/`);
    const dialog = await g.page('auth.html');
    await until(() => dialog.evaluate('document.getElementById("prompt").textContent !== ""'), 'dialog shown');
    await dialog.evaluate(`document.getElementById('user').value = ${JSON.stringify(secure.user)}; document.getElementById('pass').value = ${JSON.stringify(secure.pass)}; document.getElementById('signin').click()`);
    await at('Secret');
    assert.ok(secure.log.authorized >= 1);

    await g.evaluate('window.guppy.settings.set({ bookmarksBar: true })');
    await go(`${base}/b`);
    await at('Word b');
    await g.evaluate('document.getElementById("star").click()');
    await until(() => g.evaluate('document.querySelectorAll("#bm-items .bm").length === 1'), 'the bar shows the new bookmark');
    await g.evaluate('window.guppy.tabs.create("guppy://bookmarks")');
    const page = await g.page('guppy.localhost/bookmarks');
    await until(() => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => null), 'bookmarks page translated');
    fs.writeFileSync(dialogFile, JSON.stringify({ open: null, save: exported }));
    await page.evaluate('document.getElementById("export").click()');
    await until(() => page.evaluate('document.getElementById("result").textContent === "Bookmarks exported."'), 'export done');
    assert.match(fs.readFileSync(exported, 'utf8'), new RegExp(`HREF="${base}/b"`, 'i'));
    await page.evaluate(`window.guppyInternal.bookmarks.list().then((l) => Promise.all(l.map((b) => window.guppyInternal.bookmarks.remove(b.id))))`);
    await until(async () => (await g.evaluate('window.guppy.bookmarks.list()')).length === 0, 'bookmarks emptied');
    fs.writeFileSync(dialogFile, JSON.stringify({ open: exported, save: null }));
    await page.evaluate('document.getElementById("import").click()');
    await until(() => page.evaluate('document.getElementById("result").textContent === "1 added, 0 duplicates skipped"'), 'import done');
    assert.deepEqual((await g.evaluate('window.guppy.bookmarks.list()')).map((b) => b.url), [`${base}/b`]);
  } finally {
    await g.close();
    web.close();
    files_srv.close();
    await secure.close();
    fs.rmSync(files, { recursive: true, force: true });
  }
});

test('multi-window journey: two windows, a tab moved, an update shown in both, relaunch with the focused window session', { timeout: 420000 }, async () => {
  const web = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${request.url.slice(1)}</title>${request.url}`);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${web.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-multi-'));
  const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const uiPage = async (g, id) => {
    for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
      if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
    }
    return null;
  };
  const tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
  const active = async (page) => (await tabs(page)).find((t) => t.active);
  const go = async (page, url, title) => {
    await invokeIn(page, 'nav_go', { id: (await active(page)).id, input: url });
    await until(async () => { const t = await active(page); return t.url === url && t.title === title && !t.loading; }, `navigation to ${url}`);
  };
  const updateText = (page) => page.evaluate(() => (document.getElementById('update').hidden ? '' : document.querySelector('#update span').textContent.trim()));
  let g = await launchApp({ userDataDir: dir, language: 'en', env: { GUPPY_TEST_UPDATER: 'fake' } });
  try {
    await until(async () => (await active(g.ui))?.title === 'Home', 'home');
    await go(g.ui, `${base}/a`, 'Page a');
    const moved = (await active(g.ui)).id;
    const page = await g.page(`${base}/a`);
    const origin = await page.evaluate(() => { window.__marker = 7; return performance.timeOrigin; });
    await g.ui.evaluate(() => window.guppy.tabs.create());

    assert.equal(await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const second = await until(() => uiPage(g, 2), 'second window interface', 20000);
    await until(async () => (await active(second))?.title === 'Home', 'second window home');
    await go(second, `${base}/b`, 'Page b');

    await second.evaluate(([from, id]) => window.guppy.tabs.adopt(from, id), [1, moved]);
    await until(async () => (await active(second)).id === moved, 'the moved tab is active in the second window');
    assert.ok(!(await tabs(g.ui)).some((t) => t.id === moved), 'gone from the first window');
    assert.equal(await page.evaluate(() => window.__marker), 7, 'the moved page keeps its state');
    assert.equal(await page.evaluate(() => performance.timeOrigin), origin, 'the moved page was not reloaded');
    await g.screenshot('tauri-m128-two-windows');

    await invokeIn(g.ui, 'test_update_event', { name: 'update-downloaded', arg: { version: '9.9.9' } });
    await until(async () => (await updateText(g.ui)) === 'Restart to update' && (await updateText(second)) === 'Restart to update', 'the update is shown in both windows');
  } finally {
    await g.close();
  }

  g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    await until(async () => { const urls = (await tabs(g.ui)).map((t) => t.url); return urls.includes(`${base}/a`) && urls.includes(`${base}/b`); }, 'the focused window session is restored');
    assert.equal((await invokeIn(g.ui, 'test_state')).windows.filter((w) => w === 'main' || w.startsWith('win-')).length, 1, 'one window comes back');
  } finally {
    await g.close();
    web.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
