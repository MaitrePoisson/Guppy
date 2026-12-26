// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');
const { scan } = require('../helpers/disk-scan');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const token = () => crypto.randomBytes(5).toString('hex');
const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const needlesOf = (t) => [`n${t}`, `/p-${t}`, t];
const root = (dir) => path.join(dir, 'webview2', 'EBWebView');
const marked = (dir) => { try { return fs.readdirSync(root(dir)).filter((n) => /^(WV2Profile_67705076|Removed|TauriRemovedProfile_)/i.test(n)); } catch { return []; } };
const gone = (dir, label) => until(() => marked(dir).length === 0, label, 20000);
const present = (dir, t) => needlesOf(t).filter((n) => scan(dir, [n]).hits[n]);

function session() {
  const g = {};
  g.tabs = (page) => page.evaluate(() => window.guppy.tabs.list());
  g.uiOf = (app, id) => until(async () => {
    for (const page of app.pages().filter((p) => p.url().includes('tauri.localhost'))) {
      if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
    }
    return null;
  }, `window ${id} interface`);
  g.visit = async (app, ui, url) => {
    await until(async () => (await g.tabs(ui).catch(() => [])).find((t) => t.active && !t.loading), 'tab ready');
    await invokeIn(ui, 'nav_go', { id: (await g.tabs(ui)).find((t) => t.active).id, input: url });
    return until(() => app.pages().find((p) => p.url() === url), `page ${url}`);
  };
  g.openPrivate = async (app, host, t) => {
    const id = await invokeIn(app.ui, 'test_private_window');
    const ui = await g.uiOf(app, id);
    return { id, ui, page: await g.visit(app, ui, `${host}/p-${t}`) };
  };
  g.closeWindow = async (app, id) => {
    await invokeIn(app.ui, 'test_window', { action: 'close', window: `win-${id}` });
    await until(async () => (await invokeIn(app.ui, 'test_state')).webviews.every((w) => !w.label.endsWith(`-${id}`)), `window ${id} closed`);
  };
  return g;
}
const s = session();

test('closing a private window leaves nothing of it on disk, spares the other windows, and quitting with one open leaves no profile', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(() => '<title>Root</title>');
  const [normal, a, b] = [token(), token(), token()];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-disk-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const normalPage = await s.visit(g, g.ui, `${hosts.page}/p-${normal}`);
    const first = await s.openPrivate(g, hosts.page, a);
    const second = await s.openPrivate(g, hosts.page, b);
    assert.ok(marked(dir).length >= 2, 'two private windows have a profile each');
    const history = async () => (await invokeIn(g.ui, 'history_list', {})).map((e) => e.url);
    await until(async () => (await history()).includes(`${hosts.page}/p-${normal}`), 'positive control: the normal visit is in the history');

    await s.closeWindow(g, first.id);
    await sleep(3000);
    assert.deepEqual(present(dir, a), [], 'nothing of the closed private window is on disk while the application runs');
    assert.equal(await second.page.evaluate(() => document.cookie), `n${b}=v${b}`, 'the other private window keeps its cookie');
    assert.deepEqual(await second.page.evaluate(() => Object.keys(localStorage)), [`n${b}`], 'and its storage');
    assert.equal(await normalPage.evaluate(() => document.cookie), `n${normal}=v${normal}`, 'the normal window keeps its cookie');
    assert.ok((await history()).includes(`${hosts.page}/p-${normal}`), 'and its history');
    assert.ok(!(await history()).some((u) => u.includes(a) || u.includes(b)), 'no private address is in the history');
  } finally {
    await g.close();
    hosts.close();
  }
  await gone(dir, 'no private profile, Removed or TauriRemovedProfile folder is left after quitting with a private window open');
  assert.deepEqual(present(dir, a), [], 'nothing of the first private window after quitting');
  assert.deepEqual(present(dir, b), [], 'nothing of the second private window after quitting');
  assert.deepEqual(present(dir, normal).sort(), needlesOf(normal).sort(), 'positive control: a normal tab leaves its cookie name, storage key and path');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('after a crash with a private window open, the leftover profile is swept before the first window and the normal session comes back', { timeout: 240000 }, async () => {
  const hosts = await twoHosts(() => '<title>Root</title>');
  const [normal, secret] = [token(), token()];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-crash-'));
  const env = { GUPPY_SESSION_MS: '300' };
  let g = await launchApp({ language: 'en', userDataDir: dir, env });
  try {
    await s.visit(g, g.ui, `${hosts.page}/p-${normal}`);
    await s.openPrivate(g, hosts.page, secret);
    assert.ok(marked(dir).length >= 1, 'the private window has a profile before the crash');
    await until(() => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).urls.includes(`${hosts.page}/p-${normal}`); } catch { return false; } }, 'session written');
    execSync(`taskkill /PID ${g.pid} /T /F`, { stdio: 'ignore' });
    await g.browser.close().catch(() => {});
    await until(() => !(() => { try { return process.kill(g.pid, 0); } catch { return false; } })(), 'application gone', 10000);

    g = await launchApp({ language: 'en', userDataDir: dir, env });
    assert.deepEqual(marked(dir), [], 'the leftover profile is gone before the first window');
    assert.deepEqual(present(dir, secret), [], 'nothing of the private window on disk');
    await until(async () => (await s.tabs(g.ui)).some((t) => t.url === `${hosts.page}/p-${normal}`), 'the normal session is restored');
    const restored = await until(() => g.pages().find((p) => p.url() === `${hosts.page}/p-${normal}`), 'restored page');
    assert.equal(await restored.evaluate(() => document.cookie), `n${normal}=v${normal}`);
  } finally {
    await g.close();
    hosts.close();
  }
  await gone(dir, 'no profile after the quit following the crash');
  assert.deepEqual(present(dir, secret), [], 'nothing of the crashed private window after a clean quit');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an item pinned in a private window lives in memory only: no clips.json, nothing on disk, no trace in the other windows, and it is gone with the window', { timeout: 300000 }, async () => {
  const [normal, secret] = [token(), token()];
  const words = 'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(3);
  const page = (word) => `<!doctype html><title>Pin ${word}</title><body><article><h1>Pin ${word}</h1><p id="intro">${words} ${word}</p><p>${words}</p><p>${words}</p></article></body>`;
  const server = require('http').createServer((request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end(page(request.url.includes(secret) ? `zq${secret}` : `zq${normal}`)));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-private-clip-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const panelOf = async (label) => { for (const p of g.pages().filter((q) => q.url().includes('clip.html'))) if ((await p.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWebview.label).catch(() => '')) === label) return p; return null; };
  const pin = async (ui, site) => {
    await invokeIn(ui, 'test_context_menu');
    await site.locator('#intro').click({ button: 'right' });
    await until(async () => { const m = await invokeIn(ui, 'test_context_menu'); return m && m.entries ? m : null; }, 'a menu was requested');
    assert.equal(await invokeIn(ui, 'test_context_pick', { id: 'clip.pinPage' }), true);
  };
  const file = path.join(dir, 'clips.json');
  try {
    await s.visit(g, g.ui, `${base}/n-${normal}`);
    await pin(g.ui, g.pages().find((p) => p.url() === `${base}/n-${normal}`));
    const normalPanel = await until(() => panelOf('clip-1'), 'the normal panel');
    await until(async () => (await normalPanel.locator('.pill').count()) === 1, 'the normal item is listed');
    assert.ok(fs.readFileSync(file, 'utf8').includes(`zq${normal}`), 'positive control: a normal pin is written to clips.json');
    const before = fs.readFileSync(file, 'utf8');

    const win = await s.openPrivate(g, base, secret);
    await pin(win.ui, win.page);
    const panel = await until(() => panelOf(`clip-${win.id}`), 'the private panel');
    await until(async () => (await panel.locator('.pill').count()) === 1, 'the private panel lists only its own item');
    assert.match(await panel.locator('#view').textContent(), new RegExp(`zq${secret}`));
    assert.equal(await normalPanel.locator('.pill').count(), 1, 'the normal panel did not change');
    assert.doesNotMatch(await normalPanel.locator('#view').textContent(), new RegExp(secret));
    assert.equal(fs.readFileSync(file, 'utf8'), before, 'clips.json is untouched by the private pin');
    assert.deepEqual(await invokeIn(g.ui, 'clip_list').then((l) => l.map((c) => c.title)), [`Pin zq${normal}`]);

    await s.closeWindow(g, win.id);
    assert.equal(await panelOf(`clip-${win.id}`), null, 'closing the private window destroys its panel');
    await sleep(3000);
    assert.deepEqual(scan(dir, [`zq${secret}`]).hits, {}, 'nothing of the private item is on disk');
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
  await gone(dir, 'no private profile left after quitting');
  assert.deepEqual(scan(dir, [`zq${secret}`]).hits, {}, 'nothing of the private item after quitting');
  assert.ok(!fs.readFileSync(file, 'utf8').includes(secret), 'clips.json never held the private item');
  fs.rmSync(dir, { recursive: true, force: true });
});
