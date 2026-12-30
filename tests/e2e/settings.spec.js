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

test('settings: engine, home page, language, restore, auto update, settings:changed, persistence', { timeout: 240000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>My home</title>ok'); });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const site = `http://127.0.0.1:${srv.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-e2e-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const go = async (url, title) => {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const inSettings = async (code) => (await g.page('guppy.localhost/settings')).evaluate(code);
    const search = async (text) => { await g.ui.locator('#omnibox').fill(text); await g.ui.locator('#omnibox').press('Enter'); };
    const reached = async (prefix) => { const u = (await act()).url; return u.startsWith(prefix) || (u.startsWith('guppy://error') && decodeURIComponent(u).includes(prefix)); };
    const events = () => g.ui.evaluate(() => window.__events);
    await g.ui.evaluate(() => { window.__events = []; return window.__TAURI__.event.listen('settings:changed', (e) => window.__events.push(e.payload)); });

    await until(async () => (await act())?.title === 'Home', 'home');
    await search('red fish');
    await until(async () => (await reached('https://duckduckgo.com/?q=red')), 'DuckDuckGo by default', 45000);

    await go('guppy://settings', 'Settings');
    await until(() => inSettings('document.querySelector("input[name=engine]:checked")?.value === "duckduckgo" && document.getElementById("homepage").value === "guppy://home"'), 'initial state');
    assert.deepEqual(await inSettings('[...document.querySelectorAll("nav.cats a")].map((a) => a.textContent + ":" + document.querySelector(a.getAttribute("href")).querySelectorAll(".card").length)'), ['General:3', 'Privacy:3', 'Personalize:2', 'System:5']);
    assert.equal(await inSettings('[...document.querySelectorAll("input[type=checkbox]")].every((c) => c.getAttribute("role") === "switch" && c.labels.length === 1 && c.labels[0].textContent.trim())'), true, 'every on/off option is a labelled switch');
    assert.deepEqual(await inSettings('[...document.querySelectorAll("[role=radiogroup]")].map((g) => g.getAttribute("aria-labelledby") + ":" + g.querySelectorAll("input[type=radio]").length)'), ['engine-title:7', 'theme-title:2']);
    assert.equal(await inSettings('document.querySelector("nav.cats").getAttribute("aria-label") + document.querySelectorAll("nav.cats a[aria-current]").length'), 'Settings categories1');
    assert.equal(await inSettings('(() => { const a = document.querySelector("nav.cats a[href=\'#cat-system\']"); a.click(); return location.hash; })()'), '');
    await until(() => inSettings('document.querySelector("nav.cats a[aria-current]").getAttribute("href") === "#cat-system"'), 'category link follows the click');
    assert.equal(await inSettings('document.getElementById("restore").checked && document.getElementById("autoUpdate").checked && document.getElementById("language").value'), 'en');
    await inSettings('document.querySelector("input[name=engine][value=google]").click()');
    await until(() => inSettings('document.getElementById("status").textContent === "Saved."'), 'engine saved');
    await until(async () => (await events()).some((s) => s.searchEngine === 'google'), 'settings:changed with the new engine');
    await g.screenshot('tauri-m89-settings', await g.page('guppy.localhost/settings'));
    await g.screenshot('theme-settings', await g.page('guppy.localhost/settings'));

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await act()).title === 'Home', 'new home');
    await search('red fish');
    await until(async () => (await reached('https://www.google.com/search?q=red')), 'Google search at once');

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await act()).url === 'guppy://settings' && (await act()).title === 'Settings', 'settings in a new tab');
    const setHome = (v) => inSettings(`(() => { const h = document.getElementById('homepage'); h.value = ${JSON.stringify(v)}; document.getElementById('home-form').requestSubmit(); })()`);
    const before = (await events()).length;
    await setHome('javascript:alert(1)');
    await until(() => inSettings('document.getElementById("status").classList.contains("status-error") && document.getElementById("homepage").value === "guppy://home"'), 'value rejected');
    assert.equal((await events()).length, before, 'a refused change emits nothing');
    await setHome(site);
    await until(() => inSettings(`document.getElementById("homepage").value === ${JSON.stringify(site)} && document.getElementById("status").textContent === "Saved."`), 'home saved');
    await g.ui.locator('#home').click();
    await until(async () => (await act()).title === 'My home', 'home button -> chosen page');
    await g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).url === site, 'new tab = chosen page');

    await go('guppy://settings', 'Settings');
    await inSettings('document.getElementById("autoUpdate").click()');
    await until(() => inSettings('document.getElementById("status").textContent === "Saved."'), 'auto update saved');
    await inSettings('document.getElementById("restore").click()');
    await until(async () => (await g.ui.evaluate(() => window.guppy.settings.get())).restoreTabs === false, 'restore off');
    await inSettings('(() => { const l = document.getElementById("language"); l.value = "fr"; l.dispatchEvent(new Event("change")); })()');
    await until(async () => (await act()).title === 'Param\u00e8tres', 'language fr applied live');
    await g.ui.evaluate(() => window.guppy.settings.set({ bookmarksBar: true }));
    await until(async () => (await events()).some((s) => s.bookmarksBar === true), 'bookmarksBar change announced');

    const http_ = await g.ui.evaluate(([i]) => window.guppy.tabs.create(i), [site]);
    await until(async () => (await act()).id === http_, 'web tab');
    const web = await until(() => g.pages().find((p) => p.url() === site), 'web page');
    assert.equal(await web.evaluate(() => typeof window.guppyInternal), 'undefined');
    assert.notEqual(await web.evaluate(() => window.__TAURI__?.core.invoke('settings_get').then(() => 'ok', () => 'refused') ?? 'none'), 'ok');
    const adblock = async (call) => { const { blocked_total: total, ...rest } = await g.ui.evaluate(call); assert.equal(typeof total, 'number'); return rest; };
    assert.deepEqual(await adblock(() => window.guppy.adblock.state()), { enabled: true, allowlist: [] });
    assert.deepEqual(await adblock(() => window.guppy.adblock.toggleSite(' News.Example.ORG ')), { enabled: true, allowlist: ['news.example.org'] });
    await assert.rejects(g.ui.evaluate(() => window.guppy.adblock.toggleSite('not a host')), /invalid host/);
    assert.deepEqual((await g.ui.evaluate(() => window.guppy.settings.get())).adblockAllowlist, ['news.example.org']);
    assert.deepEqual(await adblock(() => window.guppy.adblock.toggleSite('news.example.org')), { enabled: true, allowlist: [] });
    await g.close();

    g = await launchApp({ userDataDir: dir });
    assert.deepEqual(await g.ui.evaluate(() => window.guppy.settings.get()), { searchEngine: 'google', homepage: site, restoreTabs: false, bookmarksBar: true, bookmarksBarChosen: true, autoUpdate: false, language: 'fr', theme: 'light', themeChosen: false, discardAfterMinutes: 30, memoryLimitMb: 2048, neverSleep: [], adblockEnabled: true, adblockAllowlist: [], readerFontSize: 18, readerContrast: 'normal' });
    await until(async () => (await act())?.title === 'My home', 'persistent home at startup');
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settings: ad blocking switch and exempt sites are saved on disk, an invalid entry changes nothing', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-adblock-'));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const stored = () => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    await until(async () => (await act())?.title === 'Home', 'home');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await act()).url === 'guppy://settings' && (await act()).title === 'Settings', 'settings tab');
    const inSettings = async (code) => (await g.page('guppy.localhost/settings')).evaluate(code);
    const list = () => inSettings('[...document.querySelectorAll("#allow-list li span")].map((s) => s.textContent)');
    const add = (v) => inSettings(`(() => { document.getElementById('allow-host').value = ${JSON.stringify(v)}; document.getElementById('allow-form').requestSubmit(); })()`);
    await until(() => inSettings('document.getElementById("adblockEnabled").checked && /^Blocked so far: \\d+$/.test(document.getElementById("blocked-total").textContent)'), 'initial state');
    assert.equal(await inSettings('document.getElementById("allow-empty").hidden'), false);

    await add('Example.ORG');
    await until(async () => (await list()).join() === 'example.org', 'host listed');
    assert.deepEqual(stored().adblockAllowlist, ['example.org']);
    assert.equal(await inSettings('document.getElementById("allow-empty").hidden && document.getElementById("allow-host").value === ""'), true);
    await inSettings('document.getElementById("allow-form").scrollIntoView({ block: "end" })');
    await g.screenshot('adblock-settings', await g.page('guppy.localhost/settings'));

    const before = JSON.stringify(stored());
    await add('http://x y');
    await until(() => inSettings('document.getElementById("status").classList.contains("status-error") && document.getElementById("status").textContent.startsWith("Not a site name")'), 'invalid entry refused');
    assert.equal(JSON.stringify(stored()), before, 'nothing written');
    assert.deepEqual(await list(), ['example.org']);

    await inSettings('document.querySelector("#allow-list button").click()');
    await until(async () => (await list()).length === 0, 'host removed');
    assert.deepEqual(stored().adblockAllowlist, []);

    await inSettings('document.getElementById("adblockEnabled").click()');
    await until(() => stored().adblockEnabled === false, 'switch off saved');
    assert.equal((await g.ui.evaluate(() => window.guppy.adblock.state())).enabled, false);
    await inSettings('document.getElementById("adblockEnabled").click()');
    await until(() => stored().adblockEnabled === true, 'switch on saved');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settings: the page in French, down to the permissions', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-fr-'));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    await until(() => page.evaluate('document.title === "Param\u00e8tres" && document.getElementById("language").value === "fr"'), 'French page');
    await page.evaluate('document.getElementById("permissions").scrollIntoView()');
    await g.screenshot('theme-settings-fr', page);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('settings: the Appearance choice saves the theme and applies it live, in French too', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-theme-'));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    const text = (sel) => page.evaluate((s) => document.querySelector(s).textContent.trim(), sel);
    const themeOf = (p) => p.evaluate(() => document.documentElement.dataset.theme);
    await until(() => page.evaluate('document.title === "Param\u00e8tres"'), 'French page');
    assert.equal(await text('[data-i18n="settings.theme.title"]'), 'Apparence');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('input[name=theme]')].map((r) => r.parentElement.textContent.trim())), ['Clair', 'Sombre']);
    assert.equal(await page.evaluate('document.querySelector("input[name=theme]:checked").value'), 'light');
    await page.evaluate('document.querySelector("input[name=theme][value=dark]").click()');
    await until(async () => (await themeOf(page)) === 'dark' && (await themeOf(g.ui)) === 'dark', 'dark applied live to the page and the window');
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.deepEqual([saved.theme, saved.themeChosen], ['dark', true]);
    assert.equal(await page.evaluate('document.querySelector("input[name=theme]:checked").value'), 'dark');
    await page.evaluate('document.querySelector("input[name=theme][value=light]").click()');
    await until(async () => (await themeOf(page)) === 'light' && (await themeOf(g.ui)) === 'light', 'light again');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('settings: the reading size and contrast are validated, saved and kept after a restart', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-reader-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const set = (patch) => g.ui.evaluate((p) => window.guppy.settings.set(p), patch);
    const get = () => g.ui.evaluate(() => window.guppy.settings.get());
    assert.deepEqual(await get().then((s) => [s.readerFontSize, s.readerContrast]), [18, 'normal']);
    for (const bad of [{ readerFontSize: 15 }, { readerFontSize: 30 }, { readerFontSize: 12 }, { readerFontSize: '20' }, { readerContrast: 'medium' }, { readerContrast: 1 }]) {
      await assert.rejects(set(bad), /invalid value for reader/, JSON.stringify(bad));
    }
    assert.deepEqual(await get().then((s) => [s.readerFontSize, s.readerContrast]), [18, 'normal']);
    assert.deepEqual(await set({ readerFontSize: 24, readerContrast: 'high' }).then((s) => [s.readerFontSize, s.readerContrast]), [24, 'high']);
    await g.close();
    g = await launchApp({ userDataDir: dir });
    assert.deepEqual(await get().then((s) => [s.readerFontSize, s.readerContrast]), [24, 'high']);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
    assert.deepEqual([stored.readerFontSize, stored.readerContrast], [24, 'high']);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
