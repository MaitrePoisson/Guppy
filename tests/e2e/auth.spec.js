// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');
const { startAuthServer } = require('../helpers/auth-server');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const dialogs = (g) => g.pages().filter((p) => p.url().includes('auth.html'));
const ready = (g) => until(async () => {
  const [only, ...extra] = dialogs(g);
  if (!only || extra.length) return null;
  const shown = await only.evaluate(() => document.activeElement.id === 'user' && document.getElementById('prompt').textContent !== '');
  return shown ? only : null;
}, 'one dialog ready');
const none = (g) => until(async () => dialogs(g).length === 0, 'no dialog');

async function signIn(g, user, pass, remember) {
  const dialog = await ready(g);
  await dialog.evaluate(([u, p, r]) => {
    document.getElementById('user').value = u;
    document.getElementById('pass').value = p;
    document.getElementById('remember').checked = r;
    document.getElementById('signin').click();
  }, [user, pass, !!remember]);
}

async function start(options = {}) {
  const server = await startAuthServer(options.server);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-auth-'));
  const g = await launchApp({ language: options.language ?? 'en', userDataDir: dir });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const act = async () => (await tabs()).find((t) => t.active);
  await until(async () => (await act())?.title === (options.language === 'fr' ? 'Accueil' : 'Home'), 'home');
  const go = async (url, id) => { const tab = id ?? (await act()).id; await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [tab, url]); };
  const title = (expected, id) => until(async () => (await tabs()).find((t) => (id ? t.id === id : t.active))?.title === expected, `page ${expected}`);
  return { server, g, dir, tabs, act, go, title, stop: async () => { await g.close().catch(() => {}); await server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('the dialog names the site and the realm; cancel leaves the tab alive; a wrong then right password loads the page', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.go(t.server.url + '/');
    const dialog = await ready(t.g);
    const shown = await dialog.evaluate(() => ({ prompt: document.getElementById('prompt').textContent, realm: document.getElementById('realm').textContent, type: document.getElementById('pass').type, title: document.title }));
    assert.ok(shown.prompt.includes(`http://127.0.0.1:${t.server.port}`), shown.prompt);
    assert.ok(shown.realm.includes('Guppy Test Realm'), shown.realm);
    assert.deepEqual([shown.type, shown.title], ['password', 'Sign in']);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    assert.notEqual(await dialog.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gp-bg').trim()), '', 'theme tokens loaded');
    await t.g.screenshot('auth-dialog', dialog).catch(() => {});

    await dialog.evaluate(() => document.getElementById('cancel').click());
    await none(t.g);
    await sleep(500);
    assert.equal(t.server.log.authorized, 0);
    assert.ok((await t.tabs()).length === 1, 'the tab is still there');
    assert.notEqual((await t.act()).title, 'Secret');

    await t.go(t.server.url + '/');
    await signIn(t.g, t.server.user, 'wrong-pass', false);
    await until(async () => t.server.log.headers.length >= 1, 'credentials sent');
    await sleep(300);
    await ready(t.g);
    assert.equal(t.server.log.authorized, 0);

    await signIn(t.g, t.server.user, t.server.pass, false);
    await t.title('Secret');
    await none(t.g);
    assert.ok(t.server.log.authorized >= 1);

    const { dir, server } = t;
    await t.g.close();
    const needles = [server.pass, Buffer.from(`${server.user}:${server.pass}`).toString('base64'), Buffer.from(server.pass).toString('base64')].map((s) => Buffer.from(s));
    const hits = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else {
          let b;
          try { b = fs.readFileSync(p); } catch { continue; }
          if (needles.some((n) => b.includes(n))) hits.push(p);
        }
      }
    };
    walk(dir);
    assert.deepEqual(hits, []);
  } finally { await t.stop(); }
});

test('remember for this session: one dialog for two loads, a refusal asks again', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.go(t.server.url + '/');
    await signIn(t.g, t.server.user, t.server.pass, true);
    await t.title('Secret');
    const first = t.server.log.authorized;
    await t.go(t.server.url + '/?second');
    await until(async () => t.server.log.authorized > first, 'second load authorized');
    assert.equal(dialogs(t.g).length, 0);

    t.server.setPass('new-pass-4Rt');
    const before = t.server.log.authorized;
    await t.go(t.server.url + '/?third');
    await ready(t.g);
    assert.equal(t.server.log.authorized, before);
    await signIn(t.g, t.server.user, t.server.pass, true);
    await t.title('Secret');
    const third = t.server.log.authorized;
    await t.go(t.server.url + '/?fourth');
    await until(async () => t.server.log.authorized > third, 'fourth load authorized');
    assert.equal(dialogs(t.g).length, 0);
  } finally { await t.stop(); }
});

test('two simultaneous challenges in two tabs are served one after the other', { timeout: 240000 }, async () => {
  const t = await start();
  const other = await startAuthServer({ realm: 'Second Realm' });
  try {
    const first = (await t.act()).id;
    await t.g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.tabs()).length === 2, 'second tab');
    const second = (await t.act()).id;
    await t.go(t.server.url + '/', first);
    await t.go(other.url + '/', second);
    const seen = [];
    for (let i = 0; i < 2; i++) {
      const dialog = await ready(t.g);
      for (let k = 0; k < 5; k++) { assert.equal(dialogs(t.g).length, 1); await sleep(100); }
      seen.push(await dialog.evaluate(() => document.getElementById('realm').textContent));
      await dialog.evaluate(([u, p]) => {
        document.getElementById('user').value = u;
        document.getElementById('pass').value = p;
        document.getElementById('signin').click();
      }, [t.server.user, t.server.pass]);
      await until(async () => dialog.isClosed(), 'dialog answered');
    }
    assert.equal(new Set(seen.map((s) => (s.includes('Second') ? 's2' : 's1'))).size, 2, seen.join('|'));
    await t.title('Secret', first);
    await t.title('Secret', second);
    assert.equal(dialogs(t.g).length, 0);
  } finally { await other.close(); await t.stop(); }
});

test('closing the tab closes its dialog and the app keeps working', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await t.g.ui.evaluate(() => window.guppy.tabs.create());
    await until(async () => (await t.tabs()).length === 2, 'second tab');
    const id = (await t.act()).id;
    await t.go(t.server.url + '/');
    await ready(t.g);
    await t.g.ui.evaluate((i) => window.guppy.tabs.close(i), id);
    await none(t.g);
    assert.equal((await t.tabs()).length, 1);
    await t.go(t.server.url + '/');
    await (await ready(t.g)).evaluate(() => document.getElementById('cancel').click());
    await none(t.g);
  } finally { await t.stop(); }
});

test('the dialog speaks the chosen language', { timeout: 240000 }, async () => {
  const t = await start({ language: 'fr' });
  try {
    await t.go(t.server.url + '/');
    const dialog = await ready(t.g);
    const text = await dialog.evaluate(() => document.body.innerText + '|' + document.title);
    assert.ok(text.includes(`http://127.0.0.1:${t.server.port} demande un nom d'utilisateur`), text);
    assert.ok(text.includes('Se connecter') && text.includes('Annuler') && text.endsWith('|Connexion'), text);
    await t.g.screenshot('auth-dialog-fr', dialog).catch(() => {});
    await dialog.evaluate(() => document.getElementById('cancel').click());
  } finally { await t.stop(); }
});

test('isolation: only the dialog reaches the authentication commands, and only its own', { timeout: 240000 }, async () => {
  const t = await start();
  const TRY = (command, args) => `(async () => { if (!window.__TAURI_INTERNALS__) return 'no-bridge'; try { await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args || {})}); return 'ok'; } catch (e) { return 'refused'; } })()`;
  try {
    for (const command of ['auth_info', 'auth_answer']) assert.equal(await t.g.ui.evaluate(TRY(command, { credentials: null })), 'refused', `interface ${command}`);
    const home = await t.g.page('guppy.localhost/home');
    for (const command of ['auth_info', 'auth_answer']) assert.equal(await home.evaluate(TRY(command, { credentials: null })), 'refused', `guppy page ${command}`);

    await t.go(t.server.url + '/');
    const dialog = await ready(t.g);
    const web = await t.g.page(t.server.url + '/', 5000).catch(() => null);
    if (web) for (const command of ['auth_info', 'auth_answer']) assert.equal(await web.evaluate(TRY(command, { credentials: null })), 'refused', `web page ${command}`);
    assert.equal(await dialog.evaluate(TRY('auth_info')), 'ok', 'the dialog gets its own question');
    for (const command of ['settings_get', 'tabs_list', 'tabs_create', 'history_list', 'downloads_list', 'nav_open_url', 'test_state']) {
      assert.equal(await dialog.evaluate(TRY(command, { url: 'https://example.org/' })), 'refused', `dialog ${command}`);
    }
    assert.equal(await dialog.evaluate(`typeof window.guppy + typeof window.guppyInternal.bookmarks`), 'undefinedundefined');
    assert.equal(dialogs(t.g).length, 1);
    await dialog.evaluate(() => document.getElementById('cancel').click());
    await none(t.g);
  } finally { await t.stop(); }
});

test('Digest: the dialog logs in against a Digest server', { timeout: 240000 }, async () => {
  const t = await start({ server: { scheme: 'digest' } });
  try {
    await t.go(t.server.url + '/');
    await signIn(t.g, t.server.user, 'wrong-pass', false);
    await sleep(800);
    await ready(t.g);
    assert.equal(t.server.log.authorized, 0);
    await signIn(t.g, t.server.user, t.server.pass, false);
    await t.title('Secret');
    assert.ok(t.server.log.authorized >= 1);
    assert.ok(t.server.log.headers.every((h) => h.startsWith('Digest ')), t.server.log.headers.join('|'));
  } finally { await t.stop(); }
});
