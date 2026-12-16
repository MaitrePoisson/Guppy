const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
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

test('Welcome page: keyboard-only choice, instant preview, nothing stored before Continue (2 launches)', { timeout: 120000 }, async () => {
  let dir;
  const launch = async () => {
    const g = await launchApp({ userDataDir: dir, language: null, locale: 'fr' });
    dir = g.dir;
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    return { g, win };
  };
  const wcs = (g) => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()));
  const inWelcome = (g, code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://welcome')).executeJavaScript(c), code);
  const key = (g, keyCode) => g.app.evaluate(({ webContents }, k) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://welcome'));
    for (const type of ['keyDown', 'char', 'keyUp']) if (type !== 'char' || k === 'Return') wc.sendInputEvent({ type, keyCode: type === 'char' ? '\x0d' : k }); // a real Enter also sends a char event
  }, keyCode);
  const state = (g) => inWelcome(g, `({ lang: document.documentElement.lang, btn: document.getElementById('continue').textContent, checked: document.querySelector('input:checked')?.value, focus: document.activeElement.value, names: [...document.querySelectorAll('#langs label')].map((l) => l.textContent), ready: !document.documentElement.classList.contains('i18n-pending') })`);

  let a = await launch();
  try {
    const s = await until(async () => { try { const x = await state(a.g); return x.names.length && x.ready ? x : null; } catch { return null; } }, 'welcome rendered');
    // System language preselected and focused; native names
    assert.deepStrictEqual(s.names, ['English', 'Fran\u00e7ais']);
    assert.strictEqual(s.checked, 'fr');
    assert.strictEqual(s.focus, 'fr');
    assert.strictEqual(s.btn, 'Continuer');
    // Arrow key: the page switches at once, nothing stored, the window stays in French
    await key(a.g, 'Up');
    await until(async () => (await state(a.g)).btn === 'Continue', 'preview in English');
    const p = await state(a.g);
    assert.strictEqual(p.lang, 'en');
    assert.strictEqual(p.checked, 'en');
    assert.strictEqual((await a.win.evaluate(() => window.guppy.settings.get())).language, null);
    assert.strictEqual((await a.win.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    // Language changed elsewhere (settings) while welcome is open: the page and its selection follow, Continue would not overwrite it
    await inWelcome(a.g, `document.querySelector('input[value=fr]').click()`); // preview French again
    await until(async () => (await state(a.g)).btn === 'Continuer', 'preview in French');
    await a.win.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => { const x = await state(a.g); return x.checked === 'en' && x.btn === 'Continue'; }, 'welcome follows a change made elsewhere');
    // Captures of the page itself (normal size, then 600x400 window): everything stays reachable, nothing overflows
    const shot = async (name) => {
      let b64;
      await until(async () => { try { b64 = await a.g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://welcome')).capturePage()).toPNG().toString('base64')); return b64.length > 8000; } catch { return false; } }, 'capture ' + name);
      fs.mkdirSync('.athanor/screenshots', { recursive: true });
      fs.writeFileSync(`.athanor/screenshots/${name}.png`, Buffer.from(b64, 'base64'));
    };
    await shot('i18n-welcome');
    await a.g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(600, 400));
    await until(async () => (await a.win.evaluate(() => innerWidth)) <= 600, 'window resized');
    await sleep(300);
    const fit = await inWelcome(a.g, `(() => { const r = document.getElementById('continue').getBoundingClientRect(); return { bottom: r.bottom, h: innerHeight, scroll: document.documentElement.scrollHeight > innerHeight }; })()`);
    assert.ok(fit.bottom <= fit.h && !fit.scroll, 'Continue visible without scrolling at 600x400: ' + JSON.stringify(fit));
    await shot('i18n-welcome-small');
    // Enter validates: the language is stored, the window switches, the tab goes to the home page
    await key(a.g, 'Return');
    await until(async () => (await a.win.evaluate(() => window.guppy.settings.get())).language === 'en', 'language stored');
    await until(async () => (await wcs(a.g)).some((u) => u.startsWith('guppy://home')), 'home page');
    assert.strictEqual((await a.win.evaluate(() => window.guppy.i18n.get())).lang, 'en');
  } finally { await a.g.close(); }

  a = await launch();
  try {
    await until(async () => (await a.win.evaluate(() => window.guppy.tabs.list())).some((t) => t.url === 'guppy://home'), 'home after relaunch');
    assert.strictEqual((await a.win.evaluate(() => window.guppy.settings.get())).language, 'en');
    assert.ok(!(await wcs(a.g)).some((u) => u.startsWith('guppy://welcome')));
  } finally { await a.g.close(); }
});
