const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('Historique : enregistrement, page guppy://history, suppression, vidage, persistance sur deux lancements', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => {
    res.setHeader('content-type', 'text/html');
    // /a change son titre après le chargement : l'entrée doit suivre
    res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}<script>setTimeout(() => { if (location.pathname === '/a') document.title = 'Titre final'; }, 300)</script>`);
  });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const fileUrl = pathToFileURL(path.join(ROOT, 'tests', 'fixtures', 'page-a.html')).href;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    const inTab = (prefix, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(u));
      return wc.executeJavaScript(c);
    }, [prefix, code]);
    const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8'));
    const count = (n, label) => until(() => inTab('guppy://history', `document.querySelectorAll(".hist").length === ${n}`), label);

    // Enregistrement : http(s) et file seulement, rechargement dédoublonné, guppy:// ignoré, titre mis à jour
    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    await go(`${base}/a`, 'Titre final');
    await go(`${base}/b`, 'Page b');
    await win.locator('#reload').click();
    await sleep(600);
    await go('guppy://home', 'Accueil');
    await go(fileUrl, 'Page A');
    await until(() => onDisk().length === 3, '3 entrées');
    assert.deepStrictEqual(onDisk().map((h) => [h.url, h.title]), [[fileUrl, 'Page A'], [`${base}/b`, 'Page b'], [`${base}/a`, 'Titre final']]);
    assert.ok(onDisk().every((h) => typeof h.id === 'string' && Number.isFinite(h.visitedAt)));

    // Page guppy://history : groupée par jour, filtre
    await go('guppy://history', 'Historique');
    await count(3, 'liste de 3 entrées');
    assert.deepStrictEqual(await inTab('guppy://history', '[...document.querySelectorAll(".day")].map(e => e.textContent)'), ["Aujourd'hui"]);
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), true);
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://history')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(path.join(ROOT, '.athanor', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.athanor', 'screenshots', 'm10-history-page.png'), Buffer.from(b64, 'base64'));
    const typeFilter = (v) => inTab('guppy://history', `(() => { const f = document.getElementById("filter"); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event("input")); })()`);
    await typeFilter('TITRE final');
    await count(1, 'filtre par titre');
    await typeFilter('/b');
    await count(1, 'filtre par URL');
    await typeFilter('introuvable');
    await count(0, 'filtre sans résultat');
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), false);
    await typeFilter('');
    await count(3, 'filtre vidé');

    // Clic : ouvre l'entrée (http, puis file) dans l'onglet courant
    await inTab('guppy://history', 'document.querySelectorAll(".hist .open")[1].click()');
    await until(async () => (await act()).url === `${base}/b`, 'clic → page b');
    await go('guppy://history', 'Historique');
    await count(4, 'liste (la visite de b revient en tête)');
    await inTab('guppy://history', 'document.querySelectorAll(".hist .open")[1].click()'); // file
    await until(async () => (await act()).url === fileUrl, 'clic → fichier');

    // Suppression d'une entrée, puis persistance sur deux lancements
    await go('guppy://history', 'Historique');
    await until(() => onDisk().length >= 4, 'entrées sur disque');
    const before = onDisk();
    await inTab('guppy://history', 'document.querySelectorAll(".hist .del")[0].click()');
    await until(() => onDisk().length === before.length - 1, 'suppression');
    assert.deepStrictEqual(onDisk().map((h) => h.id), before.slice(1).map((h) => h.id));
    const kept = onDisk().map((h) => [h.url, h.title]);
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual(onDisk().map((h) => [h.url, h.title]), kept);
    await go('guppy://history', 'Historique');
    await count(kept.length, 'liste persistée');

    // Vider : une première pression arme, la seconde efface
    await inTab('guppy://history', 'document.getElementById("clear").click()');
    assert.strictEqual(onDisk().length, kept.length);
    assert.match(await inTab('guppy://history', 'document.getElementById("clear").textContent'), /Confirmer/);
    await inTab('guppy://history', 'document.getElementById("clear").click()');
    await until(() => onDisk().length === 0, 'historique vidé');
    await count(0, 'liste vide');
    assert.strictEqual(await inTab('guppy://history', 'document.getElementById("empty").hidden'), false);
  } finally {
    await g.close();
    srv.close();
  }
});
