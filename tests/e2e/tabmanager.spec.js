const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { launchApp, capture, ROOT } = require('../helpers/launch');

const fx = (n) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', n)).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('TabManager : create/close/activate/navigate via IPC, vues calées sous la barre UI', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = (fn, arg) => win.evaluate(fn, arg);
    const list = () => tabs(() => window.guppy.tabs.list());
    // Vue(s) attachées + géométrie réelle côté main
    const geo = () => g.app.evaluate(({ BrowserWindow, webContents }) => {
      const w = BrowserWindow.getAllWindows()[0];
      return {
        children: w.contentView.children.map((c) => c.getBounds()),
        size: w.getContentSize(),
        wcs: webContents.getAllWebContents().length,
      };
    });
    const expectBounds = async (label) => {
      const s = await until(async () => {
        const x = await geo();
        const b = x.children[0];
        return x.children.length === 1 && b.x === 0 && b.y === 80 && b.width === x.size[0] && b.height === x.size[1] - 80 && x;
      }, 'bounds ' + label);
      return s;
    };

    await tabs(() => { window.__ups = []; window.guppy.tabs.onUpdate((l) => window.__ups.push(l)); });
    // Onglet initial ouvert au démarrage
    await until(async () => (await list()).length === 1, 'onglet initial');
    const idA = await tabs((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    const idB = await tabs((u) => window.guppy.tabs.create(u), fx('page-b.html'));
    const idC = await tabs((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    let l = await list();
    assert.strictEqual(l.length, 4);
    assert.deepStrictEqual(l.filter((t) => t.active).map((t) => t.id), [idC]);
    // Vues inactives retirées de contentView : une seule attachée
    await expectBounds('après création');

    // Activation, titre et état de chargement
    await tabs((id) => window.guppy.tabs.activate(id), idA);
    await until(async () => (await list()).find((t) => t.id === idA).title === 'Page A', 'titre A');
    assert.strictEqual((await list()).find((t) => t.id === idA).active, true);
    await expectBounds('après activation');

    // Navigation : saisie résolue côté main, états back/forward
    await tabs(([id, u]) => window.guppy.tabs.navigate(id, u), [idA, fx('page-b.html')]);
    const nb = await until(async () => { const t = (await list()).find((x) => x.id === idA); return t.title === 'Page B' && !t.loading && t; }, 'navigation vers B');
    assert.strictEqual(nb.url, fx('page-b.html'));
    assert.strictEqual(nb.canGoBack, true);
    assert.strictEqual(nb.canGoForward, false);
    assert.deepStrictEqual(Object.keys(nb).sort(), ['active', 'bookmarked', 'canGoBack', 'canGoForward', 'favicon', 'id', 'loading', 'title', 'url']);
    // Événements d'état poussés au renderer
    const ups = await tabs(() => window.__ups);
    assert.ok(ups.length > 5);
    assert.ok(ups.some((u) => u.some((t) => t.id === idA && t.loading)), 'un état loading=true a été émis');

    // Recalage : redimensionnement, maximisation, plein écran
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 600));
    await expectBounds('resize');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize());
    await expectBounds('maximize');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true));
    await expectBounds('plein écran');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false));
    await expectBounds('sortie plein écran');
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].unmaximize());
    await expectBounds('unmaximize');

    await capture(g, 'm4-tabs');

    // Fermeture : le webContents est détruit, un voisin devient actif
    const before = (await geo()).wcs;
    await tabs((id) => window.guppy.tabs.close(id), idA);
    l = await list();
    assert.strictEqual(l.length, 3);
    assert.strictEqual(l.filter((t) => t.active).length, 1);
    await until(async () => (await geo()).wcs === before - 1, 'webContents détruit');
    await expectBounds('après fermeture');

    // Fermer tous les onglets : il en reste toujours un
    for (const t of await list()) await tabs((id) => window.guppy.tabs.close(id), t.id);
    l = await list();
    assert.strictEqual(l.length, 1);
    assert.ok(![idA, idB, idC].includes(l[0].id));
    assert.strictEqual(l[0].active, true);
    await expectBounds('après fermeture de tous');

    // Arguments invalides et onglet inconnu refusés
    const bad = (fn, arg) => win.evaluate(fn, arg).then(() => 'ok', () => 'refusé');
    assert.strictEqual(await bad((id) => window.guppy.tabs.close(id), 'x'), 'refusé');
    assert.strictEqual(await bad((id) => window.guppy.tabs.close(id), 9999), 'refusé');
    assert.strictEqual(await bad(() => window.guppy.tabs.create(42)), 'refusé');
  } finally {
    await g.close();
  }
});
