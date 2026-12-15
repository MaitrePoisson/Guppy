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

// Retours du critique et du testeur (M17) : page d'erreur, historique propre, raccourcis, UA, cadres guppy://.
test('Finitions : page d\'erreur, Ctrl+Maj+T, F5, UA sans Electron, guppy:// interdit en cadre', { timeout: 180000 }, async () => {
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
    await until(async () => (await tabs()).length === 1, 'onglet initial');

    // Page valide, puis adresse injoignable → page d'erreur, URL d'origine affichée, historique intact, retour OK
    await win.evaluate((u) => window.guppy.tabs.create(u), base + '/a');
    await until(async () => (await active())?.title.startsWith('P/a'), 'page /a chargée');
    assert.ok(!/Electron|guppy\//.test((await active()).title), 'UA sans Electron ni guppy : ' + (await active()).title);
    const bad = 'http://127.0.0.1:1/x';
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, bad]);
    await until(() => wcOf('guppy://error'), "page d'erreur");
    assert.strictEqual((await active()).url, bad);
    assert.strictEqual((await active()).title, bad);
    const hist = JSON.parse(fs.readFileSync(path.join(g.dir, 'history.json'), 'utf8'));
    assert.ok(!hist.some((h) => h.url.includes(':1/')), "l'échec n'entre pas dans l'historique");
    // F5 sur la page d'erreur rejoue l'adresse d'origine (échoue encore → toujours la page d'erreur)
    await menu('F5');
    await sleep(800);
    assert.ok(await wcOf('guppy://error'), "toujours la page d'erreur");
    await win.evaluate((id) => window.guppy.tabs.action(id, 'back'), (await active()).id);
    await until(async () => (await active())?.title.startsWith('P/a'), 'retour vers la page précédente');

    // Redirection vers une adresse injoignable : page d'erreur aussi ; une navigation plus récente n'est jamais écrasée
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/redir']);
    await until(() => wcOf('guppy://error'), "erreur après redirection");
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, 'guppy://settings']);
    await sleep(1500);
    assert.ok(await wcOf('guppy://settings'), 'guppy://settings reste affichée');
    await win.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://error?u=javascript:alert(1)&d=x'), (await active()).id);
    await sleep(500);
    assert.ok(!/^javascript:/i.test((await active()).url), "u=javascript: n'est jamais affiché ni rejoué");

    // Ctrl+Maj+T rouvre l'onglet fermé
    const before = (await tabs()).length;
    await win.evaluate((id) => window.guppy.tabs.close(id), (await active()).id);
    await until(async () => (await tabs()).length === before - 1, 'onglet fermé');
    await menu('CmdOrCtrl+Shift+T');
    await until(async () => (await tabs()).length === before, 'onglet rouvert');

    // guppy://settings refusé dans un cadre d'une page web
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/frame']);
    await until(async () => (await active())?.title.startsWith('Frame'), 'page /frame');
    await sleep(1000);
    const frames = await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().flatMap((w) => w.mainFrame.frames.map((f) => f.url)));
    assert.ok(!frames.some((u) => u.startsWith('guppy:')), 'aucun cadre guppy:// : ' + JSON.stringify(frames));
  } finally {
    await g.close();
    srv.close();
  }
});
