const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launchApp, capture, ROOT } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('délai dépassé : ' + label);
}

test('Favoris : étoile, synchronisation, pages guppy://, persistance sur deux lancements', { timeout: 180000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Page ${q.url.slice(1)}</title>${q.url}`); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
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
    const star = () => win.locator('#star');
    const starOn = async () => (await star().getAttribute('aria-pressed')) === 'true';
    const inTab = (url, code) => g.app.evaluate(({ webContents }, [u, c]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().replace(/\/$/, '') === u);
      return wc.executeJavaScript(c);
    }, [url, code]);

    // Page guppy:// : étoile désactivée, aucune bascule possible
    await until(async () => (await act())?.title === 'Accueil', 'accueil');
    assert.strictEqual(await star().isDisabled(), true);
    assert.strictEqual((await act()).bookmarked, false);

    // Bascule : ajoute, l'état suit, retire, réajoute (unicité)
    await go(`${base}/a`, 'Page a');
    assert.strictEqual(await star().isEnabled(), true);
    assert.strictEqual(await starOn(), false);
    await star().click();
    await until(starOn, 'étoile allumée');
    await star().click();
    await until(async () => !(await starOn()), 'étoile éteinte');
    await star().click();
    await until(starOn, 'étoile rallumée');
    assert.strictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).length, 1);

    // Synchronisation : autre page → éteinte ; retour → allumée ; autre onglet → éteinte, retour → allumée
    await go(`${base}/b`, 'Page b');
    assert.strictEqual(await starOn(), false);
    await star().click();
    await until(starOn, 'favori b');
    await win.locator('#back').click();
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'retour sur a : étoile allumée');
    const first = (await act()).id;
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await act()).id !== first && (await act()).title === 'Accueil', 'nouvel onglet');
    assert.strictEqual(await starOn(), false);
    assert.strictEqual(await star().isDisabled(), true);
    const second = (await act()).id;
    await win.evaluate((id) => window.guppy.tabs.activate(id), first);
    await until(async () => (await act()).id === first && (await starOn()), 'retour sur le 1er onglet');
    await win.evaluate((id) => window.guppy.tabs.close(id), second); // un seul onglet guppy://home ensuite

    // Accueil : grille cliquable
    await win.locator('#home').click();
    await until(async () => (await act()).title === 'Accueil', 'accueil');
    await until(() => inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length === 2'), 'grille de 2 favoris');
    assert.deepStrictEqual(await inTab('guppy://home', '[...document.querySelectorAll("#favorites .fav .t")].map(e => e.textContent)'), ['Page b', 'Page a']);
    await inTab('guppy://home', 'document.querySelectorAll("#favorites .fav")[1].click()');
    await until(async () => (await act()).url === `${base}/a` && (await starOn()), 'clic accueil → page a');

    // guppy://bookmarks : liste, clic, suppression synchronisée avec l'étoile
    await go('guppy://bookmarks', 'Favoris');
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'liste de 2 favoris');
    const fs_ = (u) => inTab('guppy://bookmarks', u);
    assert.strictEqual(await fs_('document.getElementById("empty").hidden'), true);
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://bookmarks')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(path.join(ROOT, '.athanor', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(ROOT, '.athanor', 'screenshots', 'm9-bookmarks-page.png'), Buffer.from(b64, 'base64'));
    await fs_('document.querySelectorAll(".bm .open")[1].click()');
    await until(async () => (await act()).url === `${base}/a`, 'clic liste → page a');
    await go('guppy://bookmarks', 'Favoris');
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 2'), 'liste (2)');
    await fs_('document.querySelectorAll(".bm .del")[0].click()'); // supprime b (le plus récent)
    await until(() => inTab('guppy://bookmarks', 'document.querySelectorAll(".bm").length === 1'), 'suppression');
    assert.deepStrictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => b.url), [`${base}/a`]);
    await go(`${base}/b`, 'Page b');
    assert.strictEqual(await starOn(), false); // b n'est plus en favori
    await go(`${base}/a`, 'Page a');
    await capture(g, 'm9-star');
    assert.strictEqual(await starOn(), true);

    // Persistance : deuxième lancement avec le même profil
    await win.evaluate(() => window.guppy.settings.set({ restoreTabs: false })); // ce test attend l'accueil au relancement
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual((await win.evaluate(() => window.guppy.bookmarks.list())).map((b) => [b.title, b.url]), [['Page a', `${base}/a`]]);
    await until(async () => (await act())?.title === 'Accueil', 'accueil (2e lancement)');
    await until(() => inTab('guppy://home', 'document.querySelectorAll("#favorites .fav").length === 1'), 'grille persistée');
    await go(`${base}/a`, 'Page a');
    await until(starOn, 'étoile allumée après relance');
    await star().click(); // le retrait persiste aussi
    await until(async () => !(await starOn()), 'retrait');
    await g.close();
    g = await launchApp({ userDataDir: dir });
    win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    assert.deepStrictEqual(await win.evaluate(() => window.guppy.bookmarks.list()), []);
  } finally {
    await g.close();
    srv.close();
  }
});
