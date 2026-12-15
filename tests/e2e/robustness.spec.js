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
  throw new Error('délai dépassé : ' + label);
}

// Régressions du test indépendant M16 : session.json « null », barre de 25 onglets, rafale de window.open.
test('Robustesse : session null, barre débordante, window.open limité', { timeout: 180000 }, async () => {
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
    await until(async () => (await tabs()).length === 1, 'un onglet malgré session.json = null');

    // 25 onglets : l'onglet actif reste dans la zone visible de la barre
    for (let i = 0; i < 24; i++) await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await tabs()).length === 25, '25 onglets');
    await sleep(300);
    const visible = await win.evaluate(() => {
      const a = document.querySelector('.tab.active').getBoundingClientRect();
      const bar = document.getElementById('tabs').getBoundingClientRect();
      return a.left >= bar.left - 1 && a.right <= bar.right + 1;
    });
    assert.ok(visible, "l'onglet actif est visible");
    for (const t of (await tabs()).slice(1)) await win.evaluate((id) => window.guppy.tabs.close(id), t.id);
    await until(async () => (await tabs()).length === 1, 'retour à un onglet');

    // Rafale de window.open : 5 onglets au plus
    const id = (await tabs())[0].id;
    await win.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, `${base}/flood`]);
    await until(async () => (await tabs()).length > 1, 'onglets ouverts par la page');
    await sleep(1500);
    assert.strictEqual((await tabs()).length, 1 + 5);

  } finally {
    await g.close();
    srv.close();
  }
});
