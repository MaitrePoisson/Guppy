// Copyright (c) 2026 Maitre Poisson.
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

test('polish: error page, clean history, F5, Ctrl+Shift+T, user agent, guppy:// refused in a frame', { timeout: 240000 }, async () => {
  const srv = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    if (request.url === '/redir') return response.writeHead(302, { location: 'http://127.0.0.1:1/r' }).end();
    response.end(request.url === '/frame' ? '<title>Frame</title><iframe src="guppy://settings"></iframe><iframe src="http://guppy.localhost/settings"></iframe>' : `<title>P${request.url}</title><script>document.title += " " + navigator.userAgent</script>`);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-polish-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    const go = async (url) => g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [(await active()).id, url]);
    const errorPages = () => g.pages().filter((p) => p.url().includes('guppy.localhost/error'));
    await until(async () => (await active())?.title === 'Home', 'home');

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/a');
    await until(async () => (await active())?.title.startsWith('P/a'), 'page /a loaded');
    const title = (await active()).title;
    assert.ok(!/Electron|guppy\//i.test(title), 'user agent without Electron or guppy: ' + title);
    const bad = 'http://127.0.0.1:1/x';
    await go(bad);
    await until(async () => errorPages().length === 1, 'error page');
    assert.equal((await active()).url, bad);
    assert.equal((await active()).title, bad);
    await sleep(1500);
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.ok(history.some((h) => h.url.endsWith('/a')), 'the visited page is in the history');
    assert.ok(!history.some((h) => h.url.includes(':1/')), 'the failure does not enter history');

    assert.equal(await invoke('test_shortcut', { chord: 'f5' }), true);
    await sleep(1200);
    assert.equal(errorPages().length, 1, 'F5 on the error page replays the address and lands on the error page again');
    await g.ui.evaluate((id) => window.guppy.tabs.action(id, 'back'), (await active()).id);
    await until(async () => (await active())?.title.startsWith('P/a'), 'back to the previous page');

    await go(base + '/redir');
    await until(async () => errorPages().length === 1, 'error after redirect');
    await go('guppy://settings');
    await sleep(1500);
    assert.equal((await active()).url, 'guppy://settings', 'a newer navigation is never overwritten');
    await go('guppy://error?u=javascript:alert(1)&d=x');
    await sleep(500);
    assert.ok(!/^javascript:/i.test((await active()).url), 'u=javascript: is never displayed or replayed');

    const before = (await tabs()).length;
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), (await active()).id);
    await until(async () => (await tabs()).length === before - 1, 'tab closed');
    assert.equal(await invoke('test_shortcut', { chord: 'ctrl+shift+t' }), true);
    await until(async () => (await tabs()).length === before && !(await active()).loading, 'tab reopened');

    await go(base + '/frame');
    await until(async () => (await active())?.title.startsWith('Frame'), 'page /frame');
    await sleep(1000);
    const frames = g.pages().find((p) => p.url() === base + '/frame').frames().map((f) => f.url());
    assert.ok(!frames.some((u) => /^guppy:|guppy\.localhost/.test(u)), 'no guppy frame: ' + JSON.stringify(frames));
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
