// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const OUT = process.env.CAPTURE_DIR || path.join(SHOTS_DIR, 'captures', process.env.CAPTURE_SET || 'current');

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + label);
    await sleep(100);
  }
}

const PARAGRAPH = 'The guppy is a small, lively freshwater fish that adapts to many conditions. Keepers value it for its bright tail, its steady temperament and the way a well planted tank lets it breed without any special care. Clean water, gentle filtration and a varied diet are enough to keep a group healthy for years. ';
const ARTICLE = `<!doctype html><html><head><title>Keeping guppies</title></head><body><nav>Home Shop Login</nav><article><h1>Keeping guppies</h1>${Array.from({ length: 8 }, () => `<p>${PARAGRAPH.repeat(2)}</p>`).join('')}</article><footer>Contact</footer></body></html>`;

async function captureTheme(theme) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `guppy-captures-${theme}-`));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme, themeChosen: true, bookmarksBar: true }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([
    { id: 'b1', type: 'bookmark', title: 'Guppy docs', url: 'https://example.test/docs', parentId: null, addedAt: 1 },
    { id: 'f1', type: 'folder', title: 'Reading', parentId: null, addedAt: 2 },
    { id: 'b2', type: 'bookmark', title: 'Fish care', url: 'https://example.test/fish', parentId: 'f1', addedAt: 3 },
  ]));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([
    { id: 'h1', title: 'Water chemistry', url: 'https://example.test/water', visitedAt: now },
    { id: 'h2', title: 'Tank cycling', url: 'https://example.test/cycle', visitedAt: now - 86400000 },
  ]));
  fs.writeFileSync(path.join(dir, 'downloads.json'), JSON.stringify([
    { id: 'd1', name: 'report.pdf', url: 'https://example.test/report.pdf', savePath: path.join(dir, 'report.pdf'), totalBytes: 2048, receivedBytes: 2048, state: 'completed', startedAt: now - 5000, endedAt: now - 4000 },
    { id: 'd2', name: 'broken.zip', url: 'https://example.test/broken.zip', savePath: path.join(dir, 'broken.zip'), totalBytes: 4096, receivedBytes: 100, state: 'interrupted', startedAt: now - 3000, endedAt: now - 2000 },
  ]));
  const server = http.createServer((request, response) => {
    if (request.url === '/auth') {
      if (request.headers.authorization) { response.setHeader('content-type', 'text/html'); return response.end('<!doctype html><title>ok</title>signed in'); }
      response.writeHead(401, { 'www-authenticate': 'Basic realm="Guppy realm"' });
      return response.end();
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.url.startsWith('/article') ? ARTICLE : '<!doctype html><title>Probe</title><body><p>probe</p></body>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  const names = [];
  const shoot = async (name, page) => {
    fs.mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: path.join(OUT, `${theme}-${name}.png`) });
    names.push(name);
  };
  const open = async (url, part) => {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    const page = await until(() => g.pages().filter((p) => p.url().includes(part)).at(-1), 'page ' + part);
    await sleep(700);
    return page;
  };
  const invoke = (cmd, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a), [cmd, args]);
  try {
    await shoot('home', await g.page('guppy.localhost/home'));
    for (const name of ['settings', 'bookmarks', 'history', 'downloads']) await shoot(name, await open('guppy://' + name, `guppy.localhost/${name}`));
    await shoot('welcome', await open('guppy://welcome', 'guppy.localhost/welcome'));
    await shoot('error', await open('http://127.0.0.1:1/', 'guppy.localhost/error'));

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article');
    const probe = await until(() => g.pages().find((p) => p.url() === base + '/article'), 'article page');
    await sleep(700);
    await shoot('window', g.ui);
    assert.equal(await invoke('test_shortcut', { chord: 'ctrl+f' }), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    await sleep(500);
    await shoot('find', find);
    await find.keyboard.press('Escape').catch(() => {});

    assert.equal(await invoke('test_shortcut', { chord: 'ctrl+k' }), true);
    const palette = await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'palette');
    await sleep(500);
    await shoot('palette', palette);
    await invoke('test_shortcut', { chord: 'ctrl+k' });

    const ask = probe.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'stream', (e) => e.name)`);
    const prompt = await until(() => g.pages().find((p) => p.url().includes('permission.html')), 'permission prompt');
    await sleep(500);
    await shoot('permission', prompt);
    const [pending] = await invoke('test_permission_list');
    await invoke('test_permission_answer', { id: pending.id, answer: 'block' });
    await ask;

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/auth');
    const dialog = await until(() => g.pages().find((p) => p.url().includes('auth.html')), 'auth dialog');
    await sleep(500);
    await shoot('auth', dialog);
    await dialog.evaluate(() => document.getElementById('cancel')?.click());

    const article = await until(() => g.pages().find((p) => p.url() === base + '/article'), 'article page again');
    await article.bringToFront().catch(() => {});
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article2');
    await sleep(700);
    assert.equal(await invoke('test_shortcut', { chord: 'ctrl+alt+r' }), true);
    await shoot('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page'));
    await sleep(500);

    assert.equal(await invoke('test_shortcut', { chord: 'ctrl+shift+s' }), true);
    await until(async () => { const v = await invoke('split_state'); return v && v.shown; }, 'split view');
    await sleep(700);
    await shoot('split', g.ui);

    assert.equal(await invoke('test_private_window'), 2);
    const privateUi = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await shoot('private-window', privateUi);
    await shoot('private', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/private')), 'private page'));
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return names;
}

for (const theme of ['light', 'dark']) {
  test(`captures: the interface, every internal page and every small window in the ${theme} theme`, { timeout: 420000 }, async () => {
    const names = await captureTheme(theme);
    assert.equal(names.length, 16);
    for (const name of names) assert.ok(fs.statSync(path.join(OUT, `${theme}-${name}.png`)).size > 1000, name);
  });
}
