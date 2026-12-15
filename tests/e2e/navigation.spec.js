const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, capture, ROOT } = require('../helpers/launch');

const fx = (n) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', n)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

// Local server: /ok (counter in the title: a reload changes it), /home, /slow (never answers).
function startServer() {
  let hits = 0;
  const sockets = new Set();
  const page = (title) => `<!doctype html><title>${title}</title><body>${title}</body>`;
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') return;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(page(req.url === '/ok' ? `OK ${++hits}` : 'Home HTTP'));
  });
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  return new Promise((res) => server.listen(0, () => res({
    port: server.address().port,
    close: () => { for (const s of sockets) s.destroy(); server.close(); },
  })));
}

test('Navigation: back, forward, reload/stop, home and omnibox', { timeout: 120000 }, async () => {
  const srv = await startServer();
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const omni = win.locator('#omnibox');
    const disabled = (id) => win.locator('#' + id).isDisabled();
    const goto = async (text) => { await omni.click(); await omni.fill(text); await omni.press('Enter'); };
    const at = (url, title) => until(async () => { const t = await act(); return t.url === url && !t.loading && (!title || t.title === title); }, 'tab on ' + url);

    // New tab on a local page: back and forward greyed out, home enabled, omnibox = real URL
    await win.evaluate((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    await at(fx('page-a.html'));
    await until(async () => (await omni.inputValue()) === fx('page-a.html'), 'omnibox = tab URL');
    assert.strictEqual(await disabled('back'), true);
    assert.strictEqual(await disabled('forward'), true);
    assert.strictEqual(await disabled('home'), false);
    assert.strictEqual(await win.locator('#reload').getAttribute('data-mode'), 'reload');

    // Focus: the whole text is selected
    await omni.click();
    assert.deepStrictEqual(await omni.evaluate((e) => [e.selectionStart, e.selectionEnd, e.value.length]), [0, fx('page-a.html').length, fx('page-a.html').length]);

    // Escape: the input is discarded, the real URL comes back
    await omni.fill('abandoned text');
    await omni.press('Escape');
    assert.strictEqual(await omni.inputValue(), fx('page-a.html'));

    // Enter on a file:// URL; back becomes enabled
    await goto(fx('page-b.html'));
    await at(fx('page-b.html'), 'Page B');
    await until(async () => (await omni.inputValue()) === fx('page-b.html'), 'omnibox on B');
    await until(async () => !(await disabled('back')), 'back enabled');
    assert.strictEqual(await disabled('forward'), true);

    // Input without protocol: localhost:port/ok → http://localhost:port/ok
    const ok = `http://localhost:${srv.port}/ok`;
    await goto(`localhost:${srv.port}/ok`);
    await at(ok, 'OK 1');
    await until(async () => (await omni.inputValue()) === ok, 'omnibox on local http');

    // Retour, avance
    await win.click('#back');
    await at(fx('page-b.html'), 'Page B');
    await until(async () => !(await disabled('forward')), 'forward enabled');
    await win.click('#forward');
    await at(ok, 'OK 1');

    // Reload: the server counts one more visit
    await win.click('#reload');
    await at(ok, 'OK 2');

    // Stop: /slow never answers; reload becomes stop, a click really stops the load
    await goto(`http://localhost:${srv.port}/slow`);
    await until(async () => (await win.locator('#reload').getAttribute('data-mode')) === 'stop', 'reload becomes stop');
    await capture(g, 'm6-navigation');
    await win.click('#reload');
    await until(async () => !(await act()).loading, 'load stopped');
    await until(async () => (await win.locator('#reload').getAttribute('data-mode')) === 'reload', 'stop becomes reload again');
    assert.strictEqual((await act()).url, ok, 'the previous page stays displayed');
    await until(async () => (await omni.inputValue()) === ok, 'omnibox restored after stop');

    // Home: opens the settings home page
    const home = `http://localhost:${srv.port}/home`;
    await win.evaluate((u) => window.guppy.settings.set({ homepage: u }), home);
    await win.click('#home');
    await at(home, 'Home HTTP');

    // Tab switch: the omnibox follows the active tab
    const [first] = await tabs();
    await win.evaluate((id) => window.guppy.tabs.activate(id), first.id);
    await until(async () => (await omni.inputValue()) === (await act()).url, 'omnibox suit l\'onglet');
    assert.notStrictEqual(await omni.inputValue(), home);

    // Invalid arguments rejected
    assert.ok(await win.evaluate(() => window.guppy.tabs.action(1, 'bogus').then(() => false, () => true)));
  } finally {
    await g.close();
    srv.close();
  }
});
