const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

// Critic and tester feedback (M17): error page, clean history, shortcuts, UA, guppy:// frames.
test('Polish: error page, Ctrl+Shift+T, F5, UA without Electron, guppy:// forbidden in a frame', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    if (q.url === '/redir') { res.statusCode = 302; res.setHeader('location', 'http://127.0.0.1:1/r'); return res.end(); }
    res.end(q.url === '/frame' ? '<title>Frame</title><iframe src="guppy://settings"></iframe>' : `<title>P${q.url}</title><script>document.title += " " + navigator.userAgent</script>`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    const wcOf = (prefix) => g.app.evaluate(({ webContents }, p) => webContents.getAllWebContents().find((w) => w.getURL().startsWith(p))?.getURL() ?? null, prefix);
    const menu = (accel) => g.app.evaluate(({ Menu }, a) => {
      const all = (items) => items.flatMap((i) => [i, ...(i.submenu ? all(i.submenu.items) : [])]);
      all(Menu.getApplicationMenu().items).find((i) => i.accelerator === a).click();
    }, accel);
    await until(async () => (await tabs()).length === 1, 'initial tab');

    // Valid page, then unreachable address → error page, original URL shown, history intact, back OK
    await win.evaluate((u) => window.guppy.tabs.create(u), base + '/a');
    await until(async () => (await active())?.title.startsWith('P/a'), 'page /a loaded');
    assert.ok(!/Electron|guppy\//.test((await active()).title), 'UA without Electron or guppy: ' + (await active()).title);
    const bad = 'http://127.0.0.1:1/x';
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, bad]);
    await until(() => wcOf('guppy://error'), 'error page');
    assert.strictEqual((await active()).url, bad);
    assert.strictEqual((await active()).title, bad);
    const hist = JSON.parse(fs.readFileSync(path.join(g.dir, 'history.json'), 'utf8'));
    assert.ok(!hist.some((h) => h.url.includes(':1/')), 'the failure does not enter history');
    // F5 on the error page replays the original address (fails again → still the error page)
    await menu('F5');
    await sleep(800);
    assert.ok(await wcOf('guppy://error'), 'still the error page');
    await win.evaluate((id) => window.guppy.tabs.action(id, 'back'), (await active()).id);
    await until(async () => (await active())?.title.startsWith('P/a'), 'back to the previous page');

    // Redirect to an unreachable address: error page too; a newer navigation is never overwritten
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/redir']);
    await until(() => wcOf('guppy://error'), 'error after redirect');
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, 'guppy://settings']);
    await sleep(1500);
    assert.ok(await wcOf('guppy://settings'), 'guppy://settings stays displayed');
    await win.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://error?u=javascript:alert(1)&d=x'), (await active()).id);
    await sleep(500);
    assert.ok(!/^javascript:/i.test((await active()).url), 'u=javascript: is never displayed or replayed');

    // Ctrl+Shift+T reopens the closed tab
    const before = (await tabs()).length;
    await win.evaluate((id) => window.guppy.tabs.close(id), (await active()).id);
    await until(async () => (await tabs()).length === before - 1, 'tab closed');
    await menu('CmdOrCtrl+Shift+T');
    await until(async () => (await tabs()).length === before, 'tab reopened');

    // guppy://settings refused in a frame of a web page
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/frame']);
    await until(async () => (await active())?.title.startsWith('Frame'), 'page /frame');
    await sleep(1000);
    const frames = await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().flatMap((w) => w.mainFrame.frames.map((f) => f.url)));
    assert.ok(!frames.some((u) => u.startsWith('guppy:')), 'no guppy:// frame: ' + JSON.stringify(frames));
  } finally {
    await g.close();
    srv.close();
  }
});
