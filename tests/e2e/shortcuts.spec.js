const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { launchApp, capture } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('Raccourcis : menu applicatif, focus dans la vue web, omnibox, menu ⋮', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title><body style="margin:0"><h1>${q.url}</h1>`); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    const go = async (url, title) => {
      await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
      await until(async () => { const t = await act(); return t.url === url && t.title === title && !t.loading; }, 'navigation ' + url);
    };
    // Clique dans la page active (le focus clavier est alors dans la vue web) puis envoie le raccourci à cette vue.
    const press = (keyCode, modifiers = []) => g.app.evaluate(({ webContents }, [k, m]) => {
      const wc = webContents.getAllWebContents().find((w) => /^https?:/.test(w.getURL()) || w.getURL().startsWith('guppy://'));
      const target = webContents.getFocusedWebContents() || wc;
      for (const type of ['keyDown', 'keyUp']) target.sendInputEvent({ type, keyCode: k, modifiers: m });
    }, [keyCode, modifiers]);
    const clickInPage = () => g.app.evaluate(({ webContents }) => {
      const wc = webContents.getFocusedWebContents();
      for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 200, y: 200, button: 'left', clickCount: 1 });
    });
    const urls = async () => (await tabs()).map((t) => t.url);

    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    await go(`${base}/a`, 'Page a');
    await clickInPage();
    assert.strictEqual(await g.app.evaluate(({ webContents }) => webContents.getFocusedWebContents().getURL()), `${base}/a`, 'le focus est dans la vue web');

    // Ctrl+T : nouvel onglet ; Ctrl+Tab / Ctrl+Maj+Tab : cycle ; Ctrl+W : ferme
    await press('T', ['control']);
    await until(async () => (await tabs()).length === 2, 'Ctrl+T');
    await until(async () => (await act()).title === 'Accueil', 'accueil du nouvel onglet');
    await press('Tab', ['control']);
    await until(async () => (await act()).url === `${base}/a`, 'Ctrl+Tab');
    await press('Tab', ['control', 'shift']);
    await until(async () => (await act()).title === 'Accueil', 'Ctrl+Maj+Tab');
    await press('W', ['control']);
    await until(async () => (await tabs()).length === 1 && (await act()).url === `${base}/a`, 'Ctrl+W');

    // Alt+← / Alt+→ et Ctrl+R (compteur de chargements)
    await go(`${base}/b`, 'Page b');
    await press('Left', ['alt']);
    await until(async () => (await act()).url === `${base}/a`, 'Alt+←');
    await press('Right', ['alt']);
    await until(async () => (await act()).url === `${base}/b`, 'Alt+→');
    await g.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/b')); wc.on('did-start-loading', () => { globalThis.__reloads = (globalThis.__reloads || 0) + 1; }); });
    await press('R', ['control']);
    await until(() => g.app.evaluate(() => globalThis.__reloads === 1), 'Ctrl+R');

    // Ctrl+D : favori ; Ctrl+H : historique (onglet unique réutilisé)
    await press('D', ['control']);
    await until(async () => (await act()).bookmarked, 'Ctrl+D');
    await press('D', ['control']);
    await until(async () => !(await act()).bookmarked, 'Ctrl+D (retrait)');
    await press('H', ['control']);
    await until(async () => (await urls()).includes('guppy://history') && (await act()).url === 'guppy://history', 'Ctrl+H');
    // Ctrl+H sur l'onglet de l'historique déjà ouvert : pas de doublon
    await press('H', ['control']);
    await sleep(500);
    assert.strictEqual((await tabs()).length, 2, "Ctrl+H réutilise l'onglet existant");
    assert.strictEqual((await act()).url, 'guppy://history');

    // Ctrl+L : l'omnibox de l'interface prend le focus (depuis la vue web)
    await press('Tab', ['control']);
    await until(async () => (await act()).url === `${base}/b`, 'retour sur /b');
    await clickInPage();
    await press('L', ['control']);
    await until(() => win.evaluate(() => document.activeElement.id === 'omnibox'), 'Ctrl+L');
    assert.strictEqual(await win.evaluate(() => document.activeElement.selectionEnd - document.activeElement.selectionStart > 0), true, 'adresse sélectionnée');

    // Menu applicatif : accélérateurs déclarés
    const accel = await g.app.evaluate(({ Menu }) => {
      const out = {};
      const walk = (m) => m.items.forEach((i) => { if (i.accelerator) out[i.label] = i.accelerator; if (i.submenu) walk(i.submenu); });
      walk(Menu.getApplicationMenu());
      return out;
    });
    for (const a of ['CmdOrCtrl+T', 'CmdOrCtrl+W', 'CmdOrCtrl+L', 'CmdOrCtrl+R', 'CmdOrCtrl+D', 'CmdOrCtrl+H', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Alt+Left', 'Alt+Right']) {
      assert.ok(Object.values(accel).includes(a), 'accélérateur ' + a);
    }

    // Bouton ⋮ : Menu.popup natif avec favoris, historique, réglages, zoom
    await g.app.evaluate(({ Menu }) => {
      const orig = Menu.prototype.popup;
      Menu.prototype.popup = function (o) { globalThis.__menu = this; globalThis.__popup = { labels: this.items.map((i) => i.label), zoom: this.items.find((i) => i.label === 'Zoom')?.submenu.items.map((i) => i.label), x: o.x, y: o.y }; return orig.call(this, o); };
    });
    await win.locator('#menu').click();
    const popup = await until(() => g.app.evaluate(() => globalThis.__popup), 'popup du menu ⋮');
    await g.app.evaluate(({ Menu, BrowserWindow }) => Menu.buildFromTemplate([]).closePopup(BrowserWindow.getAllWindows()[0]));
    for (const l of ['Favoris', 'Historique', 'Réglages', 'Zoom']) assert.ok(popup.labels.includes(l), 'entrée ' + l);
    assert.deepStrictEqual(popup.zoom, ['Agrandir', 'Réduire', 'Taille réelle']);
    assert.ok(popup.x > 500 && popup.y > 40, 'ancré sous le bouton');
    // Entrées du menu ⋮ : zoom borné de la vue active, Réglages ouvre guppy://settings
    const zoomOf = () => g.app.evaluate(({ webContents }, u) => webContents.getAllWebContents().find((w) => w.getURL() === u).getZoomFactor(), `${base}/b`);
    const clickItem = (path) => g.app.evaluate((_e, p) => { let m = globalThis.__menu; let it; for (const l of p) { it = m.items.find((i) => i.label === l); m = it.submenu; } it.click(); }, path);
    await clickItem(['Zoom', 'Agrandir']);
    assert.ok(Math.abs((await zoomOf()) - 1.1) < 0.001, 'zoom 1.1');
    for (let i = 0; i < 40; i++) await clickItem(['Zoom', 'Agrandir']);
    assert.strictEqual(await zoomOf(), 3);
    for (let i = 0; i < 60; i++) await clickItem(['Zoom', 'Réduire']);
    assert.strictEqual(await zoomOf(), 0.5);
    await clickItem(['Zoom', 'Taille réelle']);
    assert.strictEqual(await zoomOf(), 1);
    await clickItem(['Réglages']);
    await until(async () => (await act()).url === 'guppy://settings', 'Réglages');
    await win.evaluate(() => window.guppy.ui.popupMenu(-1, 0)).then(() => assert.fail('coordonnées négatives acceptées'), () => {});
    await capture(g, 'm11-shortcuts');
  } finally {
    await g.close();
    srv.close();
  }
});
