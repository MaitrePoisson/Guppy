// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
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

const listen = (port = 0) => new Promise((resolve) => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Local server</title>ok'); });
  srv.listen(port, '127.0.0.1', () => resolve(srv));
});

test('internal guppy:// pages: home, limited API, served files, validated openUrl, error page retry', { timeout: 240000 }, async () => {
  const srv = await listen();
  const port = srv.address().port;
  const g = await launchApp({ language: 'en' });
  let retrySrv;
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const inPage = async (part, code) => {
      await g.page(part);
      const target = await until(async () => {
        const found = g.pages().filter((p) => p.url().includes(part));
        const current = [];
        for (const p of found) if (await p.evaluate('window.__previous !== true && document.readyState === "complete"').catch(() => false)) current.push(p);
        const usable = current.length || (await act()).url === 'guppy://home' ? current : found;
        return usable.length === 1 && usable[0];
      }, `a single current page ${part}`);
      return target.evaluate(code);
    };

    await until(async () => (await act())?.title === 'Home', 'home loaded');
    assert.equal((await act()).url, 'guppy://home');
    assert.equal(await inPage('guppy.localhost/home', 'document.querySelectorAll("#favorites .fav").length'), 0);
    assert.equal(await inPage('guppy.localhost/home', 'document.getElementById("q") !== null && !!document.querySelector("svg")'), true);
    assert.deepEqual(await inPage('guppy.localhost/home', 'Object.keys(window.guppyInternal).sort()'), ['about', 'adblock', 'bookmarks', 'browsers', 'clip', 'dashboard', 'data', 'defaultBrowser', 'dock', 'downloads', 'history', 'i18n', 'notes', 'openUrl', 'permissions', 'reader', 'settings', 'skins', 'update']);
    assert.equal(await inPage('guppy.localhost/home', 'typeof require + typeof process + typeof window.guppy'), 'undefinedundefinedundefined');
    assert.notEqual(await inPage('guppy.localhost/home', 'getComputedStyle(document.documentElement).getPropertyValue("--gp-bg").trim()'), '');
    await g.screenshot('tauri-m88-home', await g.page('guppy.localhost/home'));

    for (const [name, title] of [['history', 'History'], ['bookmarks', 'Bookmarks'], ['settings', 'Settings']]) await go('guppy://' + name, title);
    const loads = (u) => inPage('guppy.localhost/settings', `new Promise((resolve) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = ${JSON.stringify(u)}; l.onload = () => resolve(l.sheet.cssRules.length > 0); l.onerror = () => resolve(false); document.head.append(l); })`);
    assert.equal(await loads('http://guppy.localhost/internal.css'), true);
    for (const sheet of ['tokens.css', 'fonts.css', 'components.css', 'home.css', 'welcome.css', 'private.css', 'error.css', 'settings.css', 'bookmarks.css', 'downloads.css']) assert.equal(await loads(`http://guppy.localhost/${sheet}`), true, sheet);
    assert.equal(await loads('http://guppy.localhost/..%2F..%2Fpackage.json'), false);
    assert.equal(await loads('http://guppy.localhost/nope.css'), false);
    assert.equal(await loads('http://nope.guppy.localhost/internal.css'), false);

    await go(`http://127.0.0.1:${port}/`, 'Local server');
    assert.equal(await inPage(`127.0.0.1:${port}`, 'typeof window.guppyInternal + typeof window.guppy'), 'undefinedundefined');

    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'home'), (await act()).id);
    await until(async () => (await act()).url === 'guppy://home', 'home button -> home');
    await until(async () => (await act()).title === 'Home', 'home page loaded');
    await inPage('guppy.localhost/home', 'window.__previous = true');
    await g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => { const t = await act(); return t.url === 'guppy://home' && t.title === 'Home'; }, 'new tab = home');

    const home = await act();
    await inPage('guppy.localhost/home', `(() => { const q = document.getElementById('q'); q.value = '127.0.0.1:${port}'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => (await act()).url === `http://127.0.0.1:${port}/`, 'submit -> URL');
    assert.equal((await act()).id, home.id);
    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'home'), home.id);
    await until(async () => (await act()).title === 'Home', 'back to home');
    await inPage('guppy.localhost/home', `(() => { document.getElementById('q').value = 'lost cat'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => /^https:\/\/duckduckgo\.com\/\?q=lost/.test((await act()).url), 'DuckDuckGo search');

    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'home'), home.id);
    await until(async () => (await act()).title === 'Home', 'home (2)');
    const tryOpen = (u) => inPage('guppy.localhost/home', `window.guppyInternal.openUrl(${JSON.stringify(u)}).then(() => 'ok', () => 'refused')`);
    assert.equal(await tryOpen('javascript:alert(1)'), 'ok');
    await until(async () => /duckduckgo\.com/.test((await act()).url), 'javascript: treated as a search');
    assert.equal(await tryOpen(''), 'refused');
    assert.equal(await tryOpen('x'.repeat(3000)), 'refused');

    const dead = await listen();
    const deadPort = dead.address().port;
    await new Promise((resolve) => dead.close(resolve));
    const url = `http://127.0.0.1:${deadPort}/back`;
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
    const error = await g.page('guppy.localhost/error');
    await until(async () => /ERR_[A-Z_]+/.test(await error.textContent('#reason')), 'error code shown');
    assert.equal(await error.isVisible('#retry'), true);
    await g.screenshot('tauri-m196-error', error);
    retrySrv = await listen(deadPort);
    await error.click('#retry');
    await until(async () => { const t = await act(); return t.url === url && t.title === 'Local server' && !t.loading; }, 'retry reaches the page');

    await go('guppy://home', 'Home');
    await g.screenshot('tauri-m88-home-ui');
  } finally {
    await g.close();
    srv.close();
    retrySrv?.close();
  }
});

test('guppy:// addresses name a page and nothing else: other names answer a plain 404', { timeout: 240000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    await until(async () => (await act())?.title === 'Home', 'home loaded');
    for (const url of ['guppy://history.html', 'guppy://settings.html', 'guppy://internal.css', 'guppy://settings/settings.js', 'guppy://nothing', 'guppy://home/x']) {
      await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && !t.loading; }, `navigation to ${url}`);
      const body = await g.page('guppy.localhost/~/').then((p) => p.evaluate(() => document.body.innerText));
      assert.equal(body.trim(), 'Not found', url);
    }
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, 'guppy://history']);
    await until(async () => (await act()).title === 'History', 'a real page still opens');
  } finally {
    await g.close();
  }
});
