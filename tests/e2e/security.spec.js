// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const serve = () => new Promise((resolve) => {
  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<title>Web page</title><body>web</body>');
  });
  server.listen(0, '127.0.0.1', () => resolve(server));
});

const TRY = (command, args) => `(async () => {
  if (!window.__TAURI_INTERNALS__) return 'no-bridge';
  try { await window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, ${JSON.stringify(args || {})}); return 'ok'; } catch (e) { return 'refused'; }
})()`;

const PAGE_COMMANDS = ['settings_get', 'i18n_get', 'history_list', 'bookmarks_list', 'bookmarks_tree', 'downloads_list', 'update_get', 'update_check', 'update_history'];
const DOWNLOAD_COMMANDS = ['downloads_pause', 'downloads_resume', 'downloads_cancel', 'downloads_open', 'downloads_show_in_folder', 'downloads_remove', 'downloads_clear_finished'];
const TAB_COMMANDS = [['tabs_list'], ['tabs_create', { url: 'https://example.org/' }], ['tabs_close', { id: 1 }], ['tabs_activate', { id: 1 }], ['tabs_move', { id: 1, index: 0 }], ['tabs_reopen'], ['tabs_detach', { id: 1, x: 1, y: 1 }], ['tabs_adopt', { sourceWindowId: 2, id: 1 }], ['nav_go', { id: 1, input: 'x.org' }], ['nav_action', { id: 1, name: 'reload' }], ['nav_action', { id: 1, name: 'devtools' }], ['nav_action', { id: 1, name: 'reloadHard' }], ['nav_zoom', { dir: 1 }], ['devtools_snapshot'], ['devtools_view', { tab: 'console' }], ['devtools_set_dock', { dock: 'right' }], ['devtools_resize', { size: 300 }], ['devtools_clear', { kind: 'network' }], ['devtools_eval', { expression: '1' }], ['devtools_domain_rule', { domain: 'x.org', action: 'block' }], ['devtools_explain', { id: 1 }], ['devtools_open_native'], ['devtools_close'], ['update_install'], ['bookmarks_toggle'], ['find_search', { text: 'x' }], ['find_close'], ['test_quit'], ['test_state'], ['test_window', { action: 'close' }]];

test('isolation: a web page invokes nothing, a guppy:// page only its own commands', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const act = async () => (await tabs()).find((t) => t.active);
    await until(async () => (await act())?.title === 'Home', 'home loaded');
    const home = await g.page('guppy.localhost/home');

    for (const command of [...PAGE_COMMANDS, 'history_clear', 'bookmarks_toggle']) {
      assert.equal(await home.evaluate(TRY(command, command === 'i18n_get' ? {} : undefined)), command === 'bookmarks_toggle' ? 'refused' : 'ok', `guppy page ${command}`);
    }
    const before = (await tabs()).length;
    for (const [command, args] of TAB_COMMANDS) assert.equal(await home.evaluate(TRY(command, args)), 'refused', `guppy page ${command}`);
    assert.equal((await tabs()).length, before, 'no tab opened or closed by a guppy:// page');

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/');
    const web = await g.page(`${base}/`);
    await until(async () => (await act())?.title === 'Web page', 'web page loaded');
    for (const command of [...PAGE_COMMANDS, ...DOWNLOAD_COMMANDS, 'settings_set', 'history_clear', 'history_open', 'nav_open_url', 'bookmarks_add_folder']) {
      assert.equal(await web.evaluate(TRY(command, { patch: { searchEngine: 'google' }, title: 'x', id: 'x', url: 'https://example.org/' })), 'refused', `web page ${command}`);
    }
    for (const [command, args] of TAB_COMMANDS) assert.equal(await web.evaluate(TRY(command, args)), 'refused', `web page ${command}`);
    assert.equal(await web.evaluate(`(async () => { try { await window.__TAURI_INTERNALS__.invoke('plugin:event|listen', { event: 'tabs:update', target: { kind: 'Any' }, handler: 1 }); return 'ok'; } catch (e) { return 'refused'; } })()`), 'refused', 'web page event listen');
    const globals = `typeof window.__TAURI__`;
    assert.equal(await web.evaluate(globals), 'undefined', 'a web page does not see the Tauri global API');
    await web.evaluate(`new Promise((resolve) => { const f = document.createElement('iframe'); f.id = 'same'; f.src = '/'; f.onload = resolve; document.body.append(f); })`);
    const inner = web.frames().find((f) => f !== web.mainFrame() && f.url().startsWith(base));
    assert.equal(await inner.evaluate(globals), 'undefined', 'nor does a frame of that page');
    assert.equal(await home.evaluate(`typeof window.__TAURI__`), 'object', 'a guppy:// page keeps its bridge');
    assert.equal(await web.evaluate(`typeof window.guppy + typeof window.guppyInternal`), 'undefinedundefined');
    assert.equal((await g.ui.evaluate(() => window.guppy.settings.get())).searchEngine !== 'google', true, 'settings untouched');

    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('settings_get').then(() => 'ok', () => 'refused')), 'ok', 'the interface keeps its commands');
    const mine = (await act()).id;
    const ui = (command, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then(() => 'ok', () => 'refused'), [command, args]);
    for (const [command, args] of TAB_COMMANDS.filter(([c]) => c.startsWith('devtools_'))) assert.equal(await ui(command, args), 'refused', `the interface cannot call ${command}`);
    for (const name of ['devtools', 'reloadHard']) assert.equal(await ui('nav_action', { id: mine, name }), 'refused', `the interface cannot run ${name}`);
    for (const [command, args] of [['tabs_close', {}], ['tabs_activate', {}], ['tabs_detach', { x: 1, y: 1 }], ['nav_go', { input: 'x.org' }], ['nav_action', { name: 'reload' }]]) {
      assert.equal(await ui(command, { ...args, id: mine + 1000 }), 'refused', `${command} on a tab the window does not own`);
    }
    assert.equal((await tabs()).length, before + 1, 'no tab closed by a foreign id');
  } finally {
    await g.close();
    srv.close();
  }
});

test('isolation: http://guppy.localhost is refused from a web page, an iframe and a script tag', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/');
    const web = await g.page(`${base}/`);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).some((t) => t.title === 'Web page' && !t.loading), 'web page loaded');

    assert.equal(await web.evaluate(`fetch('http://guppy.localhost/internal.css').then((r) => 'status ' + r.status, () => 'blocked')`), 'blocked');
    assert.equal(await web.evaluate(`fetch('http://guppy.localhost/home', { mode: 'no-cors' }).then((r) => r.type, () => 'blocked')`) !== 'basic', true);
    const asStyle = (u) => web.evaluate(`new Promise((resolve) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = ${JSON.stringify(u)}; l.onload = () => resolve(l.sheet.cssRules.length > 0 ? 'loaded' : 'empty'); l.onerror = () => resolve('error'); document.head.append(l); })`);
    assert.notEqual(await asStyle('http://guppy.localhost/internal.css'), 'loaded');
    for (const sheet of ['tokens.css', 'components.css', 'home.css']) assert.notEqual(await asStyle(`http://guppy.localhost/${sheet}`), 'loaded', sheet);
    const asScript = (u) => web.evaluate(`new Promise((resolve) => { window.__ran = false; const s = document.createElement('script'); s.src = ${JSON.stringify(u)}; s.onload = () => resolve('loaded'); s.onerror = () => resolve('error'); document.head.append(s); })`);
    assert.equal(await asScript('http://guppy.localhost/home.js'), 'error');

    await web.evaluate(`(() => { const f = document.createElement('iframe'); f.id = 'probe'; f.src = 'http://guppy.localhost/settings'; document.body.append(f); })()`);
    await sleep(2500);
    const frames = web.frames().filter((f) => f.url().includes('guppy.localhost'));
    for (const frame of frames) {
      assert.equal(await frame.evaluate(`typeof window.guppyInternal + typeof (window.__TAURI__ && window.__TAURI__.core)`), 'undefinedundefined', 'no bridge in a framed guppy.localhost');
      assert.doesNotMatch(await frame.evaluate('document.body.innerText'), /Settings|Search engine/);
    }
    const sandbox = await web.evaluate(`document.getElementById('probe').contentDocument === null`);
    assert.equal(sandbox, true, 'the frame is cross-origin');
    assert.equal(await web.evaluate(`new Promise((resolve) => { const i = new Image(); i.onload = () => resolve('loaded'); i.onerror = () => resolve('error'); i.src = 'http://guppy.localhost/home.html'; })`), 'error');
  } finally {
    await g.close();
    srv.close();
  }
});

async function dismissing(g, promise) {
  const invoke = (name, args) => g.ui.evaluate(([n, a]) => window.__TAURI__.core.invoke(n, a), [name, args]);
  const drain = async () => {
    for (const prompt of await invoke('test_permission_list')) await invoke('test_permission_answer', { id: prompt.id, answer: 'dismiss' }).catch(() => {});
  };
  let done = false;
  const settled = promise.finally(() => { done = true; });
  while (!done) {
    await drain();
    await sleep(100);
  }
  await sleep(300);
  await drain();
  return settled;
}

test('web permissions: denied unless the site was allowed, native browser features locked down', { timeout: 240000 }, async () => {
  const srv = await serve();
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/');
    const web = await g.page(`${base}/`);
    await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).some((t) => t.title === 'Web page' && !t.loading), 'web page loaded');

    const queried = await web.evaluate(`Promise.all(['geolocation', 'camera', 'microphone', 'notifications', 'clipboard-read'].map((name) => navigator.permissions.query({ name }).then((s) => s.state, (e) => 'error ' + e.name)))`);
    assert.deepEqual(queried, ['prompt', 'prompt', 'prompt', 'prompt', 'denied'], 'nothing is kept in the profile; clipboard-read stays denied');

    const asked = await dismissing(g, web.evaluate(`new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(() => resolve(['granted']), (e) => Notification.requestPermission().then((n) => resolve([e.code, n])));
    })`));
    assert.deepEqual(asked, [1, 'denied']);
    assert.equal(await dismissing(g, web.evaluate(`navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => 'granted', (e) => e.name)`)), 'NotAllowedError');
    await g.ui.evaluate(() => window.guppy.permissions.set('127.0.0.1', 'camera', 'allow'));
    assert.equal(await web.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then((s) => { s.getTracks().forEach((t) => t.stop()); return 'granted'; }, (e) => e.name)`), 'granted', 'an explicit Allow is honored');
    assert.equal(await web.evaluate(`navigator.clipboard.readText().then(() => 'granted', (e) => e.name)`), 'NotAllowedError');

    await web.evaluate(() => {
      const button = (id, action) => Object.assign(document.body.appendChild(document.createElement('button')), { id, onclick: action });
      button('fs', () => { window.fsResult = document.body.requestFullscreen().then(() => document.fullscreenElement !== null, () => false); });
      button('copy', () => { window.copyResult = navigator.clipboard.writeText('guppy').then(() => 'copied', (e) => e.name); });
    });
    await web.click('#fs');
    assert.equal(await web.evaluate('window.fsResult'), true, 'fullscreen still granted');
    await web.evaluate('document.exitFullscreen()');
    await web.click('#copy');
    assert.equal(await web.evaluate('window.copyResult'), 'copied', 'clipboard copy still granted');

    let state;
    for (let n = 0; n < 60; n++) {
      state = await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'));
      const open = state.webviews.filter((w) => w.lockDown && w.lockDown.autofill);
      if (!open.length) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const off = { contextMenus: true, statusBar: false, zoomControl: false, autofill: false, passwordAutosave: false };
    const locked = (label) => state.webviews.find((w) => w.label === label)?.lockDown;
    const tab = state.webviews.find((w) => w.label.startsWith('tab-') && w.url.startsWith(base)).label;
    assert.deepEqual(locked(tab), { ...off, acceleratorKeys: false }, 'tab webview settings');
    assert.deepEqual(locked('ui-1'), { ...off, acceleratorKeys: true }, 'interface webview settings');
  } finally {
    await g.close();
    srv.close();
  }
});

test('external links: mailto and tel go to the system, file, ms-settings, javascript and unknown schemes never open', { timeout: 240000 }, async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const hook = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-ext-')), 'opened.txt');
  const page = (request, response) => {
    response.setHeader('content-type', 'text/html');
    const links = ['mailto:a@example.org', 'tel:+33123456789', 'file:///C:/Windows/win.ini', 'ms-settings:privacy', 'search-ms:query=x', 'weird-scheme:x', 'weird-scheme:y', 'ms-msdt:/id'];
    response.end(`<title>Links</title><body>${links.map((l, i) => `<a id="l${i}" href="${l}">${l}</a>`).join(' ')}</body>`);
  };
  const srv = await new Promise((resolve) => { const s = http.createServer(page); s.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en', env: { GUPPY_E2E_EXTERNAL_FILE: hook } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/`);
    const web = await g.page(`${base}/`);
    await until(async () => (await tabs()).some((t) => t.title === 'Links' && !t.loading), 'links page loaded');
    const opened = () => (fs.existsSync(hook) ? fs.readFileSync(hook, 'utf8').split(/\r?\n/).filter(Boolean) : []);
    const before = (await tabs()).length;

    await web.evaluate(() => document.getElementById('l0').click());
    await until(() => opened().length === 1, 'mailto delegated');
    await web.evaluate(() => document.getElementById('l1').click());
    await until(() => opened().length === 2, 'tel delegated');
    assert.deepEqual(opened(), ['mailto:a@example.org', 'tel:+33123456789']);

    for (let i = 2; i < 8; i++) await web.evaluate((n) => document.getElementById('l' + n).click(), i);
    for (const url of ['mailto:b@example.org', 'file:///C:/Windows/win.ini', 'ms-settings:privacy', 'search-ms:query=x', 'javascript:window.__ran=1', 'weird-scheme:x', 'tel:+3300']) await web.evaluate((u) => { window.open(u); }, url);
    await sleep(1500);
    assert.deepEqual(opened(), ['mailto:a@example.org', 'tel:+33123456789', 'mailto:b@example.org', 'tel:+3300'], 'only mail and phone reach the system');
    assert.equal((await tabs()).length, before, 'no tab opened by a refused scheme');
    assert.equal(await web.evaluate('window.__ran === undefined'), true, 'window.open(javascript:) never runs');
    assert.equal((await tabs()).find((t) => t.active).url, `${base}/`, 'the page stays where it was');
  } finally {
    await g.close();
    srv.close();
  }
});
