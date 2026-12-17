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
  let failure;
  while (Date.now() < end) {
    try { v = await fn(); if (v) return v; failure = undefined; } catch (error) { if (!/disposed|destroyed/i.test(String(error))) throw error; failure = error; }
    await sleep(100);
  }
  throw new Error('timed out: ' + label + (failure ? ' (' + failure.message + ')' : ''));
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
    assert.ok(txt.includes('Se connecter') && txt.includes('Annuler') && txt.includes('M\u00e9moriser') && txt.endsWith('|Connexion'), txt);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    const png = await until(() => g.app.evaluate(async ({ webContents }) => {
      try { return (await webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html')).capturePage()).toPNG().toString('base64'); } catch { return null; }
    }), 'capture');
    fs.writeFileSync(path.join(SHOTS_DIR, 'auth-dialog-fr.png'), Buffer.from(png, 'base64'));
    await key(g, 'Escape');
  } finally { await stop(); }
});

const click = (g, id) => inDialog(g, `document.getElementById('${id}').click()`);
// Fills the open dialog and submits it (remember = tick the box first).
async function signIn(g, user, pass, remember) {
  await ready(g);
  await typeInto(g, user);
  await key(g, 'Tab');
  await typeInto(g, pass);
  if (remember) await click(g, 'remember');
  await click(g, 'signin');
}
const settle = (act, title) => until(async () => (await act()).title === title, `page ${title}`);

test('remember for this session: one dialog for two loads, then a refusal brings the dialog back', async () => {
  const { server, g, act, go, stop } = await start();
  try {
    await go(server.url + '/');
    await signIn(g, server.user, server.pass, true);
    await settle(act, 'Secret');
    const after1 = server.log.authorized;
    await go(server.url + '/?second');
    await until(async () => server.log.authorized > after1, 'second load authorized');
    assert.strictEqual(await dialogs(g), 0); // asked once for the two loads
    await settle(act, 'Secret');
    // The server changes the password: the remembered pair is refused, the dialog is back and nothing is lost.
    server.setPass('new-pass-4Rt');
    const before = server.log.authorized;
    await go(server.url + '/?third');
    await ready(g);
    assert.strictEqual(server.log.authorized, before);
    await signIn(g, server.user, server.pass, true);
    await settle(act, 'Secret');
    // The new pair was remembered in place of the old one.
    await go(server.url + '/?fourth');
    await sleep(800);
    assert.strictEqual(await dialogs(g), 0);
    await settle(act, 'Secret');
  } finally { await stop(); }
});

test('not remembered: Chromium forgets the credentials, the next load asks again', async () => {
  const { server, g, act, go, stop } = await start();
  try {
    await go(server.url + '/');
    await signIn(g, server.user, server.pass, false);
    await settle(act, 'Secret');
    await sleep(500); // the cache is cleared when the page stops loading
    const after1 = server.log.authorized;
    await go(server.url + '/?again');
    await ready(g); // the dialog again, and no request carried credentials meanwhile
    assert.strictEqual(server.log.authorized, after1);
    await key(g, 'Escape');
    await settle(act, 'Denied');
  } finally { await stop(); }
});

test('Digest: the dialog logs in against a Digest server', async () => {
  const server = await startAuthServer({ scheme: 'digest' });
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    const act = () => win.evaluate(() => window.guppy.tabs.list()).then((l) => l.find((t) => t.active));
    await until(async () => (await act())?.title, 'home');
    const go = async (url) => { await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]); };
    await go(server.url + '/');
    await signIn(g, server.user, 'wrong-pass', false);
    await ready(g); // refused: asked again
    assert.strictEqual(server.log.authorized, 0);
    await signIn(g, server.user, server.pass, false);
    await settle(act, 'Secret');
    assert.ok(server.log.authorized >= 1);
    assert.ok(server.log.headers.every((h) => h.startsWith('Digest ')), server.log.headers.join('|'));
  } finally { await g.close(); await server.close(); }
});

test('the dialog is accessible: roles, tab order, trapped focus, no password in attributes, fits 600x400', async () => {
  const server = await startAuthServer({ realm: 'Long realm '.repeat(8) + 'END' });
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await g.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(600, 400));
    const act = () => win.evaluate(() => window.guppy.tabs.list()).then((l) => l.find((t) => t.active));
    await until(async () => (await act())?.title, 'home');
    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, server.url + '/']);
    await ready(g);
    const a11y = await inDialog(g, `(() => {
      const f = document.querySelector('[role=dialog]');
      const text = (ids) => ids.split(' ').map((i) => document.getElementById(i)?.textContent.trim()).join(' ');
      return { label: text(f.getAttribute('aria-labelledby')), desc: text(f.getAttribute('aria-describedby')), modal: f.getAttribute('aria-modal'),
        labels: ['user', 'pass', 'remember'].map((i) => document.querySelector('label[for=' + i + ']')?.textContent.trim() || document.getElementById(i).closest('label')?.textContent.trim()),
        fits: { w: document.documentElement.scrollWidth <= innerWidth, h: f.scrollHeight <= f.clientHeight }, size: [innerWidth, innerHeight], checked: document.getElementById('remember').checked };
    })()`);
    assert.strictEqual(a11y.label, 'Sign in');
    assert.ok(a11y.desc.includes('requires a username') && a11y.desc.includes('END'), a11y.desc);
    assert.strictEqual(a11y.modal, 'true');
    assert.ok(a11y.labels.every(Boolean), JSON.stringify(a11y.labels));
    assert.strictEqual(a11y.checked, false); // off by default
    assert.ok(a11y.fits.w && a11y.fits.h && a11y.size[0] <= 600 && a11y.size[1] <= 400, JSON.stringify(a11y));
    // Tab order and trap: user → pass → remember → cancel → signin → user; Shift+Tab goes back to signin.
    const active = () => inDialog(g, 'document.activeElement.id');
    const order = [await active()];
    for (let i = 0; i < 5; i++) { await key(g, 'Tab'); await sleep(60); order.push(await active()); }
    assert.deepStrictEqual(order, ['user', 'pass', 'remember', 'cancel', 'signin', 'user']);
    await g.app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => !w.isDestroyed() && w.getURL().endsWith('/auth/auth.html'));
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', modifiers: ['shift'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab', modifiers: ['shift'] });
    });
    await until(async () => (await active()) === 'signin', 'Shift+Tab wraps to the last control');
    // The typed password never shows in an attribute (aria-*, title, value of another element, data-*).
    await inDialog(g, "document.getElementById('pass').focus()");
    await typeInto(g, 'zq-hidden-pw-77');
    const leaks = await inDialog(g, `[...document.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => a.value.includes('zq-hidden-pw-77') && !(e.id === 'pass' && a.name === 'value')).map((a) => e.tagName + '@' + a.name)).concat(document.body.innerText.includes('zq-hidden-pw-77') ? ['text'] : [])`);
    assert.deepStrictEqual(leaks, []);
    assert.strictEqual(await inDialog(g, "document.getElementById('pass').type"), 'password');
    await key(g, 'Escape');
  } finally { await g.close(); await server.close(); }
});
