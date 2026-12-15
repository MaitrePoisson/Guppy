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

test('Barre d\'onglets : affichage, activation, molette, ✕, « + », dernier onglet remplacé', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tab = win.locator('#tabs .tab');
    const list = () => win.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tab.count()) === 1, 'onglet initial affiché');

    // « + » : nouvel onglet ; 3 onglets avec des pages locales
    await win.click('#newtab');
    await until(async () => (await tab.count()) === 2, 'onglet créé par « + »');
    const [t1, t2] = await list();
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t1.id, fx('page-a.html')]);
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t2.id, fx('page-b.html')]);
    await win.evaluate((u) => window.guppy.tabs.create(u), fx('page-a.html'));
    await until(async () => (await tab.count()) === 3, '3 onglets');
    await until(async () => (await tab.locator('.title').allTextContents()).join('|') === 'Page A|Page B|Page A', 'titres affichés');

    // Onglet actif stylé : un seul, le dernier créé
    assert.strictEqual(await win.locator('#tabs .tab.active').count(), 1);
    assert.strictEqual(await tab.nth(2).evaluate((e) => e.classList.contains('active')), true);

    // Clic = activer
    await tab.nth(0).click();
    await until(async () => tab.nth(0).evaluate((e) => e.classList.contains('active')), 'activation par clic');
    assert.strictEqual((await list()).find((t) => t.active).id, t1.id);

    // ✕ visible au survol seulement (onglet inactif)
    const closeVis = (i) => tab.nth(i).locator('.close').evaluate((e) => getComputedStyle(e).visibility);
    await win.mouse.move(600, 500);
    assert.strictEqual(await closeVis(1), 'hidden');
    await tab.nth(1).hover();
    assert.strictEqual(await closeVis(1), 'visible');

    // Titre tronqué : très long titre → ellipsis, largeur bornée
    await g.app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getTitle() === 'Page B');
      wc.executeJavaScript("document.title = 'Un titre vraiment très très long qui ne tient pas dans un onglet'");
    });
    await until(async () => (await tab.nth(1).locator('.title').textContent()).startsWith('Un titre'), 'long titre');
    const m = await tab.nth(1).evaluate((e) => ({ w: e.getBoundingClientRect().width, tr: getComputedStyle(e.querySelector('.title')).textOverflow }));
    assert.strictEqual(m.tr, 'ellipsis');
    assert.ok(m.w <= 220 && m.w >= 120, 'largeur 120–220 : ' + m.w);

    // Spinner : classe loading reflète l'état de chargement
    const spinSeen = win.evaluate(() => new Promise((res) => {
      const mo = new MutationObserver(() => { if (document.querySelector('.tab.loading')) { mo.disconnect(); res(true); } });
      mo.observe(document.getElementById('tabs'), { attributes: true, subtree: true, childList: true });
      setTimeout(() => res(false), 8000);
    }));
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t1.id, fx('page-b.html')]);
    assert.strictEqual(await spinSeen, true, 'spinner affiché pendant le chargement');
    await until(async () => (await win.locator('.tab.loading').count()) === 0, 'spinner retiré');

    await capture(g, 'm5-tabbar');

    // Clic molette = fermer ; la vue est détruite
    await tab.nth(1).click({ button: 'middle' });
    await until(async () => (await tab.count()) === 2, 'fermeture par molette');
    assert.strictEqual((await list()).length, 2);

    // ✕ ferme aussi, sans activer l'onglet
    await tab.nth(0).hover();
    await tab.nth(0).locator('.close').click();
    await until(async () => (await tab.count()) === 1, 'fermeture par ✕');

    // Dernier onglet : fermable, mais toujours remplacé
    const last = (await list())[0].id;
    await tab.nth(0).click({ button: 'middle' });
    await until(async () => { const l = await list(); return l.length === 1 && l[0].id !== last; }, 'dernier onglet remplacé');
    assert.strictEqual(await tab.count(), 1);
    assert.strictEqual(await win.locator('#tabs .tab.active').count(), 1);
  } finally {
    await g.close();
  }
});
