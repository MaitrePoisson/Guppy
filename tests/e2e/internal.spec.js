const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, capture, ROOT, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('Pages internes guppy:// : accueil, preload limité, openUrl validé', { timeout: 120000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Serveur local</title>ok'); });
  await new Promise((r) => srv.listen(0, r));
  const port = srv.address().port;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    // JS exécuté dans la page de l'onglet actif (repéré par son URL), côté main
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);

    // Premier onglet = accueil servi par le protocole guppy://
    await until(async () => (await act())?.title === 'Accueil', 'accueil chargé');
    assert.strictEqual((await act()).url, 'guppy://home');
    assert.strictEqual(await win.locator('#omnibox').inputValue(), 'guppy://home');
    assert.strictEqual(await inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length'), 0);
    assert.strictEqual(await inTab('guppy://home', 'document.getElementById("q") !== null && !!document.querySelector("svg")'), true);
    assert.deepStrictEqual(await inTab('guppy://home', 'Object.keys(window.guppyInternal).sort()'), ['bookmarks', 'history', 'openUrl', 'settings']);
    assert.strictEqual(await inTab('guppy://home', 'typeof require + typeof process'), 'undefinedundefined');
    assert.strictEqual(await inTab('guppy://home', 'window.guppy === undefined'), true); // pas l'API de l'UI
    await capture(g, 'm7-home');
    // capturePage de la fenêtre n'inclut pas les vues web : on capture aussi la page d'accueil elle-même
    const b64 = await g.app.evaluate(async ({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://home'));
      return (await wc.capturePage()).toPNG().toString('base64');
    });
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'm7-home-page.png'), Buffer.from(b64, 'base64'));

    // Les 4 pages sont servies ; une page inconnue ou un fichier hors liste est refusé
    for (const [name, title] of [['history', 'Historique'], ['bookmarks', 'Favoris'], ['settings', 'Réglages']]) {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, 'guppy://' + name]);
      await until(async () => (await act()).title === title, 'page ' + name);
    }
    const code = (u) => inTab('guppy://settings', `fetch(${JSON.stringify(u)}).then(r => r.status, () => 'bloqué')`);
    assert.strictEqual(await code('guppy://settings/internal.css'), 200);
    assert.strictEqual(await code('guppy://settings/internal-preload.js'), 200); // fichier plat autorisé (pas de secret)
    assert.strictEqual(await code('guppy://settings/..%2F..%2Fpackage.json'), 404);
    assert.strictEqual(await code('guppy://nope/'), 'bloqué') // autre origine : refusé par la CSP
    assert.strictEqual(await code('guppy://settings/nope.js'), 404);

    // Une page web ordinaire n'a AUCUN preload
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, `http://localhost:${port}/`]);
    await until(async () => (await act()).title === 'Serveur local', 'page web');
    assert.strictEqual(await inTab(`http://localhost:${port}`, 'typeof window.guppyInternal + typeof window.guppy'), 'undefinedundefined');

    // ⌂ rouvre l'accueil ; un nouvel onglet aussi
    await win.locator('#home').click();
    await until(async () => (await act()).url === 'guppy://home', '⌂ → accueil');
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => { const t = await act(); return t.url === 'guppy://home' && t.title === 'Accueil'; }, 'nouvel onglet = accueil');

    // Champ de recherche de l'accueil : saisie → resolveInput → navigation de CET onglet
    const home = await act();
    await inTab('guppy://home', `(() => { const q = document.getElementById('q'); q.value = 'localhost:${port}'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => (await act()).url === `http://localhost:${port}/`, 'soumission → URL');
    assert.strictEqual((await act()).id, home.id);
    // Texte libre → moteur de recherche
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Accueil', 'retour accueil');
    await inTab('guppy://home', `(() => { document.getElementById('q').value = 'chat perdu'; document.getElementById('search').requestSubmit(); })()`);
    await until(async () => /^https:\/\/duckduckgo\.com\/\?q=chat/.test((await act()).url), 'recherche DuckDuckGo');

    // openUrl : un javascript: n'est jamais ouvert (traité comme recherche) ; entrée vide ou trop longue refusée
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Accueil', 'accueil (2)');
    const tryOpen = (u) => inTab('guppy://home', `window.guppyInternal.openUrl(${JSON.stringify(u)}).then(() => 'ok', () => 'refusé')`);
    assert.strictEqual(await tryOpen('javascript:alert(1)'), 'ok'); // devient une recherche texte, jamais un javascript:
    await until(async () => /duckduckgo\.com/.test((await act()).url), 'javascript: traité comme recherche');
    assert.strictEqual(await tryOpen(''), 'refusé');
    assert.strictEqual(await tryOpen('x'.repeat(3000)), 'refusé');
  } finally {
    await g.close();
    srv.close();
  }
});
