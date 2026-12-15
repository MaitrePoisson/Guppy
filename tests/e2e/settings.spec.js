const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, ROOT } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

// Enregistre (et coupe) les requêtes vers les moteurs : déterministe, sans réseau.
const spyEngines = (g) => g.app.evaluate(({ session }) => {
  globalThis.__reqs = [];
  session.fromPartition('persist:guppy-tabs').webRequest.onBeforeRequest({ urls: ['https://duckduckgo.com/*', 'https://www.google.com/*'] }, (d, cb) => { globalThis.__reqs.push(d.url); cb({ cancel: true }); });
});
const reqs = (g) => g.app.evaluate(() => globalThis.__reqs);

test('Réglages : moteur et accueil, effet immédiat, persistance', { timeout: 150000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Mon accueil</title>ok'); });
  await new Promise((r) => srv.listen(0, r));
  srv.unref();
  const site = `http://localhost:${srv.address().port}/`;
  let g = await launchApp();
  const dir = g.dir;
  try {
    let win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const act = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);
    const search = async (text) => { await win.locator('#omnibox').fill(text); await win.locator('#omnibox').press('Enter'); };

    // Défaut : DuckDuckGo
    await spyEngines(g);
    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    await search('poisson rouge');
    await until(async () => (await reqs(g)).includes('https://duckduckgo.com/?q=poisson%20rouge'), 'recherche DuckDuckGo par défaut');

    // Page des réglages : état initial reflété, puis choix de Google (clic réel)
    await search('guppy://settings');
    await until(async () => (await act()).url === 'guppy://settings', 'page réglages');
    await until(() => inTab('guppy://settings', 'document.querySelector("input[name=engine]:checked")?.value === "duckduckgo" && document.getElementById("homepage").value === "guppy://home"'), 'état initial');
    await inTab('guppy://settings', 'document.querySelector("input[name=engine][value=google]").click()');
    await until(() => inTab('guppy://settings', 'document.getElementById("status").textContent === "Enregistré."'), 'moteur enregistré');
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(path.join(ROOT, '.athanor', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.athanor', 'screenshots', 'm12-settings-page.png'), Buffer.from(b64, 'base64'));

    // Effet immédiat sur l'omnibox (sans redémarrer)
    await win.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await act()).title === 'Accueil', 'nouvel accueil');
    await search('poisson rouge');
    await until(async () => (await reqs(g)).includes('https://www.google.com/search?q=poisson%20rouge'), 'recherche Google');

    // Page d'accueil : valeur invalide refusée (affichage ramené à l'enregistré), valeur valide appliquée à ⌂
    await search('guppy://settings');
    await until(async () => (await act()).url === 'guppy://settings', 'retour réglages');
    const setHome = (v) => inTab('guppy://settings', `(() => { const h = document.getElementById('homepage'); h.value = ${JSON.stringify(v)}; document.getElementById('home-form').requestSubmit(); })()`);
    await setHome('javascript:alert(1)');
    await until(() => inTab('guppy://settings', 'document.getElementById("status").classList.contains("bad") && document.getElementById("homepage").value === "guppy://home"'), 'valeur refusée');
    await setHome(site);
    await until(() => inTab('guppy://settings', `document.getElementById("homepage").value === ${JSON.stringify(site)} && document.getElementById("status").textContent === "Enregistré."`), 'accueil enregistré');
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Mon accueil', '⌂ → page choisie');
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).url === site, 'nouvel onglet = page choisie');

    // Les pages web n'ont pas accès aux réglages
    assert.strictEqual(await inTab(site.replace(/\/$/, ''), 'typeof window.guppyInternal'), 'undefined');
  } finally {
    await g.close();
  }

  // Persistance : même profil, nouveau lancement
  g = await launchApp({ userDataDir: dir });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const act = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    await until(async () => (await act())?.title === 'Mon accueil', 'accueil persistant au démarrage');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.settings.get()), { searchEngine: 'google', homepage: site, restoreTabs: true });
    await spyEngines(g);
    await until(async () => (await win.locator('#omnibox').inputValue()) === site, 'omnibox synchronisée');
    await win.locator('#omnibox').fill('poisson rouge');
    await win.locator('#omnibox').press('Enter');
    await until(async () => (await reqs(g)).includes('https://www.google.com/search?q=poisson%20rouge'), 'Google après redémarrage');
  } finally {
    await g.close();
    srv.close();
  }
});
