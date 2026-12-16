const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');
const { startAuthServer } = require('../helpers/auth-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

const dialogs = (g) => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html')).length);
// Runs `code` in the (single) dialog once its script has finished (title translated, focus set).
const inDialog = (g, code) => g.app.evaluate(({ webContents }, c) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html'))?.executeJavaScript(c), code);
const ready = (g) => until(async () => (await dialogs(g)) === 1 && (await inDialog(g, "document.activeElement && document.activeElement.id === 'user' && document.getElementById('prompt').textContent !== ''")), 'dialog ready');
const key = (g, keyCode) => g.app.evaluate(({ webContents }, k) => {
  const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html'));
  for (const type of k === 'Enter' ? ['keyDown', 'char', 'keyUp'] : ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: k }); // Enter needs its char event to submit a form
}, keyCode);
const typeInto = (g, text) => g.app.evaluate(({ webContents }, s) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html')).insertText(s), text);
const tabTitle = async (win) => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);

async function start(language) {
  const server = await startAuthServer();
  const g = await launchApp(language ? { language } : {});
  const win = await g.app.firstWindow();
  const act = () => win.evaluate(() => window.guppy.tabs.list()).then((l) => l.find((t) => t.active));
  await until(async () => (await act())?.title, 'home');
  const go = async (url) => { await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]); };
  return { server, g, win, act, go, stop: async () => { await g.close(); await server.close(); } };
}

test('cancel, wrong password then right password, profile keeps no credentials', async () => {
  const { server, g, win, act, go, stop } = await start();
  try {
    // Cancel (Escape): the 401 page is shown.
    await go(server.url + '/');
    await ready(g);
    const shown = await inDialog(g, `({ prompt: document.getElementById('prompt').textContent, realm: document.getElementById('realm').textContent, type: document.getElementById('pass').type,
      active: document.activeElement.id, title: document.title, role: document.querySelector('[role=dialog]') !== null })`);
    assert.ok(shown.prompt.includes(`http://127.0.0.1:${server.port}`), shown.prompt);
    assert.ok(shown.realm.includes('Guppy Test Realm'), shown.realm);
    assert.deepStrictEqual([shown.type, shown.active, shown.title, shown.role], ['password', 'user', 'Sign in', true]);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    // capturePage fails now and then right after a window opens: retried.
    const png = await until(() => g.app.evaluate(async ({ webContents }) => {
      try { return (await webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html')).capturePage()).toPNG().toString('base64'); } catch { return null; }
    }), 'capture');
    fs.writeFileSync(path.join(SHOTS_DIR, 'auth-dialog.png'), Buffer.from(png, 'base64'));
    await key(g, 'Escape');
    await until(async () => (await dialogs(g)) === 0, 'dialog closed');
    await until(async () => (await act()).title === 'Denied', 'denied page');
    assert.strictEqual(server.log.authorized, 0);

    // Wrong password (Enter submits): the dialog comes back, the page stays denied.
    await go(server.url + '/');
    await ready(g);
    await typeInto(g, server.user);
    await key(g, 'Tab');
    await typeInto(g, 'wrong');
    await key(g, 'Enter');
    await until(async () => server.log.headers.length >= 1, 'credentials sent');
    await sleep(300);
    await ready(g); // a new dialog replaced the first one
    assert.strictEqual(server.log.authorized, 0);

    // Right password: the protected page loads, the dialog is gone.
    await typeInto(g, server.user);
    await key(g, 'Tab');
    await typeInto(g, server.pass);
    await inDialog(g, "document.getElementById('signin').click()");
    await until(async () => (await act()).title === 'Secret', 'secret page');
    assert.strictEqual(await dialogs(g), 0);
    assert.ok(server.log.authorized >= 1);
    const dir = g.dir;
    await stop();
    // The profile (cookies, caches, stores, logs) holds neither the password nor the encoded Authorization value.
    const needles = [server.pass, Buffer.from(`${server.user}:${server.pass}`).toString('base64'), Buffer.from(server.pass).toString('base64')].map((s) => Buffer.from(s));
    const hits = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else { let b; try { b = fs.readFileSync(p); } catch { continue; } if (needles.some((n) => b.includes(n))) hits.push(p); } } };
    walk(dir);
    assert.deepStrictEqual(hits, []);
  } finally { await stop().catch(() => {}); }
});

test('tab closed while the dialog is open: dialog closed, app still alive', async () => {
  const { server, g, win, act, go, stop } = await start();
  try {
    await win.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await win.evaluate(() => window.guppy.tabs.list())).length === 2, 'second tab');
    await go(server.url + '/');
    await ready(g);
    const id = (await act()).id;
    await win.evaluate((i) => window.guppy.tabs.close(i), id);
    await until(async () => (await dialogs(g)) === 0, 'dialog closed with its tab');
    assert.strictEqual((await win.evaluate(() => window.guppy.tabs.list())).length, 1);
    // Still usable: a new login works.
    await go(server.url + '/');
    await ready(g);
    await key(g, 'Escape');
    await until(async () => (await act()).title === 'Denied', 'denied page after reuse');
  } finally { await stop(); }
});

test('one dialog at a time for a page whose images need the same login', async () => {
  const { server, g, go, stop } = await start();
  try {
    await go(server.url + '/page');
    await ready(g);
    for (let i = 0; i < 10; i++) { assert.ok((await dialogs(g)) <= 1); await sleep(100); }
    await key(g, 'Escape');
    await sleep(500);
    assert.ok((await dialogs(g)) <= 1);
  } finally { await stop(); }
});

test('the dialog speaks the chosen language', async () => {
  const { server, g, go, stop } = await start('fr');
  try {
    await go(server.url + '/');
    await ready(g);
    const txt = await inDialog(g, "document.body.innerText + '|' + document.title");
    assert.ok(txt.includes(`http://127.0.0.1:${server.port} demande un nom d'utilisateur`), txt);
    assert.ok(txt.includes('Se connecter') && txt.includes('Annuler') && txt.endsWith('|Connexion'), txt);
    await key(g, 'Escape');
  } finally { await stop(); }
});
