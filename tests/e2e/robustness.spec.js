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
  throw new Error('timeout: ' + label);
}

// Regressions from independent test M16: session.json "null", bar with 25 tabs, window.open burst.
test('Robustness: null session, overflowing bar, limited window.open', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(q.url === '/flood' ? '<title>Flood</title><script>for (let i = 0; i < 30; i++) window.open("/x" + i)</script>' : `<title>P</title>${q.url}`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await g.close();
    fs.writeFileSync(path.join(dir, 'session.json'), 'null');
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).length === 1, 'one tab despite session.json = null');

    // 25 tabs: the active tab stays within the visible area of the bar
    for (let i = 0; i < 24; i++) await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await tabs()).length === 25, '25 tabs');
    await sleep(300);
    const visible = await win.evaluate(() => {
      const a = document.querySelector('.tab.active').getBoundingClientRect();
      const bar = document.getElementById('tabs').getBoundingClientRect();
      return a.left >= bar.left - 1 && a.right <= bar.right + 1;
    });
    assert.ok(visible, 'the active tab is visible');
    for (const t of (await tabs()).slice(1)) await win.evaluate((id) => window.guppy.tabs.close(id), t.id);
    await until(async () => (await tabs()).length === 1, 'back to one tab');

    // window.open burst: 5 tabs at most
    const id = (await tabs())[0].id;
    await win.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, `${base}/flood`]);
    await until(async () => (await tabs()).length > 1, 'tabs opened by the page');
    await sleep(1500);
    assert.strictEqual((await tabs()).length, 1 + 5);

  } finally {
    await g.close();
    srv.close();
  }
});
