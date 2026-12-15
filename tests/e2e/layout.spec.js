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

test('Mise en page à 600×400 : barre d\'outils sans débordement, omnibox visible, onglets sans chevauchement', { timeout: 90000 }, async () => {
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tab = win.locator('#tabs .tab');
    await until(async () => (await tab.count()) === 1, 'onglet initial');
    const [t0] = await win.evaluate(() => window.guppy.tabs.list());
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [t0.id, fx('page-a.html')]);
    await until(async () => (await tab.locator('.title').first().textContent()) === 'Page A', 'titre Page A');
    await capture(g, 'm14-one-tab');

    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(600, 400));
    for (let i = 0; i < 9; i++) await win.evaluate((u) => window.guppy.tabs.create(u), fx(i % 2 ? 'page-b.html' : 'page-a.html'));
    await until(async () => (await tab.count()) === 10, '10 onglets');
    await until(async () => (await win.evaluate(() => innerWidth)) === 600, 'fenêtre 600 px');
    await sleep(300);

    const m = await win.evaluate(() => {
      const r = (e) => e.getBoundingClientRect();
      const tb = document.getElementById('toolbar'), bar = document.getElementById('tabbar');
      const omni = r(document.getElementById('omnibox'));
      const tabs = [...document.querySelectorAll('#tabs .tab')].map(r);
      const nt = r(document.getElementById('newtab'));
      return {
        toolbar: [tb.scrollWidth, tb.clientWidth], tabbar: [bar.scrollWidth, bar.clientWidth],
        omni: { w: omni.width, left: omni.left, right: omni.right },
        tabs: tabs.map((t) => ({ l: t.left, r: t.right, w: t.width })),
        newtab: { l: nt.left, r: nt.right }, width: innerWidth,
      };
    });
    assert.ok(m.toolbar[0] <= m.toolbar[1], 'barre d\'outils : ' + m.toolbar);
    assert.ok(m.tabbar[0] <= m.tabbar[1], 'barre d\'onglets : ' + m.tabbar);
    assert.ok(m.omni.w >= 150 && m.omni.left >= 0 && m.omni.right <= m.width, 'omnibox visible : ' + JSON.stringify(m.omni));
    for (let i = 1; i < m.tabs.length; i++) assert.ok(m.tabs[i].l >= m.tabs[i - 1].r - 0.5, `onglets ${i - 1}/${i} se chevauchent`);
    assert.ok(m.tabs.every((t) => t.w >= 48 && t.w < 220), 'onglets rétrécis : ' + m.tabs.map((t) => Math.round(t.w)));
    assert.ok(m.tabs[m.tabs.length - 1].r <= m.newtab.l + 0.5 && m.newtab.r <= m.width, '« + » visible, après les onglets');
    await capture(g, 'm14-many-tabs');
  } finally {
    await g.close();
  }
});
