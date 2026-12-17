const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, ROOT, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

// Records (and cancels) requests to the engines: deterministic, no network.
const spyEngines = (g) => g.app.evaluate(({ session }) => {
  globalThis.__reqs = [];
  session.fromPartition('persist:guppy-tabs').webRequest.onBeforeRequest({ urls: ['https://duckduckgo.com/*', 'https://www.google.com/*'] }, (d, cb) => { globalThis.__reqs.push(d.url); cb({ cancel: true }); });
});
const reqs = (g) => g.app.evaluate(() => globalThis.__reqs);

test('Settings: engine and home, immediate effect, persistence', { timeout: 150000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>My home</title>ok'); });
  await new Promise((r) => srv.listen(0, r));
  srv.unref();
  const site = `http://localhost:${srv.address().port}/`;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const act = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);
    const search = async (text) => { await win.locator('#omnibox').fill(text); await win.locator('#omnibox').press('Enter'); };

    // Default: DuckDuckGo
    await spyEngines(g);
    await until(async () => (await act())?.title === 'Home', 'home');
    await search('red fish');
    await until(async () => (await reqs(g)).includes('https://duckduckgo.com/?q=red%20fish'), 'DuckDuckGo search by default');

    // Settings page: initial state reflected, then Google chosen (real click)
    await search('guppy://settings');
    await until(async () => (await act()).url === 'guppy://settings', 'settings page');
    await until(() => inTab('guppy://settings', 'document.querySelector("input[name=engine]:checked")?.value === "duckduckgo" && document.getElementById("homepage").value === "guppy://home"'), 'initial state');
    await inTab('guppy://settings', 'document.querySelector("input[name=engine][value=google]").click()');
    await until(() => inTab('guppy://settings', 'document.getElementById("status").textContent === "Saved."'), 'engine saved');
    let b64;
    await until(async () => { // capturePage can fail with UnknownVizError until the view has been composited
      try { b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).capturePage()).toPNG().toString('base64')); return true; } catch { return false; }
    }, 'settings page capture');
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'm12-settings-page.png'), Buffer.from(b64, 'base64'));

    // Immediate effect on the omnibox (no restart)
    await win.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await act()).title === 'Home', 'new home');
    await search('red fish');
    await until(async () => (await reqs(g)).includes('https://www.google.com/search?q=red%20fish'), 'Google search');

    // Home page: invalid value rejected (display reset to the saved one), valid value applied to the home button
    await search('guppy://settings');
    await until(async () => (await act()).url === 'guppy://settings', 'back to settings');
    const setHome = (v) => inTab('guppy://settings', `(() => { const h = document.getElementById('homepage'); h.value = ${JSON.stringify(v)}; document.getElementById('home-form').requestSubmit(); })()`);
    await setHome('javascript:alert(1)');
    await until(() => inTab('guppy://settings', 'document.getElementById("status").classList.contains("bad") && document.getElementById("homepage").value === "guppy://home"'), 'value rejected');
    await setHome(site);
    await until(() => inTab('guppy://settings', `document.getElementById("homepage").value === ${JSON.stringify(site)} && document.getElementById("status").textContent === "Saved."`), 'home saved');
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'My home', 'home button -> chosen page');
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).url === site, 'new tab = chosen page');

    // Web pages have no access to settings
    assert.strictEqual(await inTab(site.replace(/\/$/, ''), 'typeof window.guppyInternal'), 'undefined');
  } finally {
    await g.close();
  }

  // Persistence: same profile, new launch
  g = await launchApp({ userDataDir: dir });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const act = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    await until(async () => (await act())?.title === 'My home', 'persistent home at startup');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.settings.get()), { searchEngine: 'google', homepage: site, restoreTabs: true, bookmarksBar: false, autoUpdate: true, language: 'en', discardAfterMinutes: 30 });
    await spyEngines(g);
    await until(async () => (await win.locator('#omnibox').inputValue()) === site, 'omnibox synced');
    await win.locator('#omnibox').fill('red fish');
    await win.locator('#omnibox').press('Enter');
    await until(async () => (await reqs(g)).includes('https://www.google.com/search?q=red%20fish'), 'Google after restart');
  } finally {
    await g.close();
    srv.close();
  }
});
