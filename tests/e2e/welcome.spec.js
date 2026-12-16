const test = require('node:test');
const assert = require('node:assert');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

test('First launch: welcome screen until a language is validated (4 launches, French system)', { timeout: 240000 }, async () => {
  let dir;
  // language: null = nothing written to the profile: the language stays unchosen between launches.
  const launch = async () => {
    const g = await launchApp({ userDataDir: dir, language: null, locale: 'fr' });
    dir = g.dir;
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const settled = async () => { const l = await tabs(); return l.length && l.every((t) => !t.loading) && l.every((t) => t.url) ? l : null; };
    return { g, win, tabs, settled, settings: () => win.evaluate(() => window.guppy.settings.get()) };
  };
  const inWelcome = (g, code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://welcome')).executeJavaScript(c), code);

  // 1. First launch: the welcome tab replaces the home page, in the system language (fr), nothing stored
  let a = await launch();
  try {
    const l = await until(a.settled, 'first tab');
    assert.deepStrictEqual(l.map((t) => t.url), ['guppy://welcome']);
    assert.ok(l[0].active);
    await until(async () => (await a.tabs())[0].title === 'Bienvenue', 'translated title');
    assert.strictEqual((await a.settings()).language, null);
    assert.strictEqual((await a.win.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    assert.strictEqual(await inWelcome(a.g, 'document.getElementById("continue").textContent'), 'Continuer');
  } finally { await a.g.close(); }

  // 2. Closed without choosing: back at the next launch; leaving the page without validating changes nothing either
  a = await launch();
  try {
    const l = await until(a.settled, 'welcome again');
    assert.deepStrictEqual(l.map((t) => t.url), ['guppy://welcome']);
    await a.win.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://settings'), l[0].id);
    await until(async () => (await a.tabs())[0].url === 'guppy://settings', 'navigated away');
    assert.strictEqual((await a.settings()).language, null);
  } finally { await a.g.close(); }

  // 3. Restored tabs (settings) + welcome as an extra active tab; the choice (Continue) opens the home page
  a = await launch();
  try {
    const l = await until(async () => { const x = await a.settled(); return x?.length === 2 ? x : null; }, 'restored + welcome');
    assert.deepStrictEqual(l.map((t) => t.url), ['guppy://settings', 'guppy://welcome']);
    assert.ok(l[1].active);
    await inWelcome(a.g, 'document.getElementById("continue").click()');
    await until(async () => (await a.tabs())[1].url === 'guppy://home', 'welcome -> home');
    assert.strictEqual((await a.settings()).language, 'fr');
  } finally { await a.g.close(); }

  // 4. Validated: no welcome any more (the previous session, without home or welcome, is restored)
  a = await launch();
  try {
    const l = await until(a.settled, 'restored');
    assert.deepStrictEqual(l.map((t) => t.url), ['guppy://settings']);
    assert.strictEqual((await a.settings()).language, 'fr');
  } finally { await a.g.close(); }
});
