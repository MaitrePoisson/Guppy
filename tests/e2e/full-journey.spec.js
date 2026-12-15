const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, capture } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

// Parcours utilisateur de bout en bout, uniquement par l'interface (clics et saisie dans l'omnibox).
test('Parcours complet : onglets, navigation, favori, historique, redémarrage, target=_blank', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    if (q.url === '/popup') return res.end('<title>Popup</title><a id="blank" target="_blank" href="/b">ouvrir</a>');
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const at = (url, title) => until(async () => { const t = await act(); return t?.url === url && (!title || t.title === title) && !t.loading; }, 'onglet sur ' + url);
    const type = async (text) => { const o = win.locator('#omnibox'); await o.click(); await o.fill(text); await o.press('Enter'); };
    const starOn = async () => (await win.locator('#star').getAttribute('aria-pressed')) === 'true';

    // 1. Lancement : un onglet, la page d'accueil
    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    assert.strictEqual((await tabs()).length, 1);

    // 2. Deux onglets, navigation par l'omnibox
    await type(`${base}/a`);
    await at(`${base}/a`, 'Page a');
    await win.locator('#newtab').click();
    await until(async () => (await tabs()).length === 2 && (await act()).title === 'Accueil', 'second onglet');
    await type(`${base}/b`);
    await at(`${base}/b`, 'Page b');
    await win.locator('#omnibox').click();
    await type(`${base}/c`);
    await at(`${base}/c`, 'Page c');
    await win.locator('#back').click();
    await at(`${base}/b`);
    await win.locator('#forward').click();
    await at(`${base}/c`);
    await win.locator('.tab').first().click(); // retour au premier onglet
    await at(`${base}/a`);

    // 3. Favori par l'étoile, puis historique
    await win.locator('#star').click();
    await until(starOn, 'étoile allumée');
    await type('guppy://history');
    await until(async () => (await act()).title === 'Historique', 'page historique');
    const inHist = (code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://history')).executeJavaScript(c), code);
    await until(() => inHist('document.querySelectorAll(".hist").length >= 3'), 'historique : a, b, c');
    const urls = await inHist('[...document.querySelectorAll(".hist .open")].map(e => e.href || e.textContent)');
    for (const p of ['/a', '/b', '/c']) assert.ok(urls.join('\n').includes(p), 'historique contient ' + p);
    await capture(g, 'm16-journey');

    // 4. Redémarrage avec le même profil : onglets restaurés, favori et historique conservés
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await until(async () => (await tabs()).some((t) => t.url === `${base}/c`) && (await tabs()).some((t) => t.url === 'guppy://history'), 'onglets restaurés');
    assert.strictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url).join(), `${base}/a`);
    const hist = JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    assert.ok(JSON.stringify(hist).includes(`${base}/b`), 'historique persisté');
    await win.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === 'guppy://history').id);
    await type(`${base}/a`);
    await at(`${base}/a`);
    await until(starOn, 'étoile allumée après relance');

    // 5. target=_blank → nouvel onglet interne, jamais une fenêtre
    await type(`${base}/popup`);
    await at(`${base}/popup`, 'Popup');
    const n = (await tabs()).length;
    await g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).executeJavaScript('document.getElementById("blank").click()', true), `${base}/popup`);
    await until(async () => (await tabs()).length === n + 1, 'onglet target=_blank');
    await at(`${base}/b`, 'Page b');
    assert.strictEqual(await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1);
  } finally {
    await g.close();
    srv.close();
  }
});
