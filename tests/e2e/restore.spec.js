const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('Zoom au clavier et restauration des onglets (deux lancements, option désactivable)', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title><h1>${q.url}</h1>`); });
  await new Promise((r) => srv.listen(0, r));
  srv.unref();
  const base = `http://localhost:${srv.address().port}`;
  const open = async (g) => {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    return { win, tabs, urls: async () => (await tabs()).map((t) => t.url), act: async () => (await tabs()).find((t) => t.active) };
  };
  let g = await launchApp();
  const dir = g.dir;
  try {
    const { win, tabs, act } = await open(g);
    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };

    // Zoom : Ctrl+= / Ctrl+- / Ctrl+0 depuis le focus de la vue web, borné 0.5–3
    await go(`${base}/a`, 'Page a');
    const zoom = () => g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).getZoomFactor(), `${base}/a`);
    const press = (key) => g.app.evaluate(({ webContents }, k) => {
      const target = webContents.getFocusedWebContents();
      for (const type of ['keyDown', 'keyUp']) target.sendInputEvent({ type, keyCode: k, modifiers: ['control'] });
    }, key);
    await g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).focus(), `${base}/a`);
    await press('=');
    await until(async () => Math.abs((await zoom()) - 1.1) < 0.001, 'Ctrl+= → 1.1');
    await press('-'); await press('-');
    await until(async () => Math.abs((await zoom()) - 0.9) < 0.001, 'Ctrl+- ×2 → 0.9');
    await press('0');
    await until(async () => (await zoom()) === 1, 'Ctrl+0 → 1');
    for (let i = 0; i < 40; i++) await press('=');
    await until(async () => (await zoom()) === 3, 'borne haute 3');
    for (let i = 0; i < 60; i++) await press('-');
    await until(async () => (await zoom()) === 0.5, 'borne basse 0.5');

    // Session : onglet /a, onglet /b (actif), onglet d'accueil (non sauvegardé), page interne
    await win.evaluate((u) => window.guppy.tabs.create(u), `${base}/b`);
    await until(async () => (await act()).url === `${base}/b`, 'onglet /b');
    await win.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).length === 3, '3 onglets');
    await win.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await act()).url === 'guppy://settings', 'réglages');
    await win.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === `${base}/b`).id);
  } finally {
    await g.close();
  }

  // 2e lancement : mêmes onglets (hors accueil), même onglet actif
  g = await launchApp({ userDataDir: dir });
  try {
    const { win, tabs, urls, act } = await open(g);
    const want = [`${base}/a`, `${base}/b`, 'guppy://settings'];
    await until(async () => JSON.stringify(await urls()) === JSON.stringify(want), 'onglets restaurés (ordre et URLs)');
    assert.strictEqual((await act()).url, `${base}/b`, 'onglet actif restauré');
    await until(async () => (await tabs()).every((t) => !t.loading && t.title !== t.url), 'pages chargées');
    // Option désactivée dans les réglages (page réelle, clic réel) → rien à rouvrir ensuite
    await win.evaluate((id) => window.guppy.tabs.activate(id), (await tabs()).find((t) => t.url === 'guppy://settings').id);
    await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://settings')).executeJavaScript('document.getElementById("restore").click()'));
    await until(async () => (await win.evaluate(() => window.guppy.settings.get())).restoreTabs === false, 'option désactivée');
  } finally {
    await g.close();
  }

  // 3e lancement : option coupée → un seul onglet d'accueil ; le profil ne garde pas l'ancienne session
  g = await launchApp({ userDataDir: dir });
  try {
    const { win, tabs, urls } = await open(g);
    await until(async () => (await tabs()).length === 1, 'un seul onglet');
    await until(async () => (await tabs())[0].title === 'Accueil', 'accueil');
    assert.deepStrictEqual(await urls(), ['guppy://home']);
    await win.evaluate(() => window.guppy.settings.set({ restoreTabs: true }));
    await win.evaluate((u) => window.guppy.tabs.create(u), `${base}/a`);
    await until(async () => (await urls()).includes(`${base}/a`), 'onglet /a chargé');
  } finally {
    await g.close();
  }

  // 4e lancement : option réactivée avant la fermeture → l'onglet /a revient
  g = await launchApp({ userDataDir: dir });
  try {
    const { urls } = await open(g);
    await until(async () => (await urls()).length === 1 && (await urls())[0] === `${base}/a`, 'session réactivée');
  } finally {
    await g.close();
    srv.close();
  }
});
