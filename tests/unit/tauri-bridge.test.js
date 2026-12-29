// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const { CHANNELS, pick, install } = require('../../tauri-bridge');

const API = require('../fixtures/guppy-api.json');
const COMMAND_EXCEPTIONS = {
  'tabs:navigate': 'nav_go',
  'tabs:action': 'nav_action',
  'internal:openUrl': 'nav_open_url',
  'find:i18n': 'i18n_get',
  'palette:i18n': 'i18n_get',
  'menu:i18n': 'i18n_get',
  'split:i18n': 'i18n_get',
};

const NO_PAYLOAD = ['permissions:changed', 'bookmarks:changed', 'ui:focus-omnibox', 'downloads:changed', 'history:changed', 'find:focus', 'palette:focus', 'menu:focus', 'ui:focus-menu', 'suggest:changed'];

const SURFACES = [
  { kind: 'ui', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/index.html' } },
  { kind: 'internal', location: { protocol: 'guppy:', hostname: 'home', pathname: '/' } },
  { kind: 'find', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/find/find.html' } },
  { kind: 'auth', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/auth/auth.html' } },
  { kind: 'permission', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/permission/permission.html' } },
  { kind: 'split', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/split/split.html' } },
  { kind: 'palette', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/palette/palette.html' } },
  { kind: 'menu', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/menu/menu.html' } },
  { kind: 'suggest', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/suggest/suggest.html' } },
];

const expectedCommand = (channel) => COMMAND_EXCEPTIONS[channel]
  || channel.replace(/^internal:/, '').replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/:/g, '_');

function fakeWindow() {
  const calls = [];
  const listeners = {};
  const offs = [];
  const targets = [];
  const window = {
    __TAURI__: {
      webview: { getCurrentWebview: () => ({ label: 'ui-2' }) },
      core: { invoke: (command, payload) => { calls.push({ command, payload }); return Promise.resolve(command); } },
      event: {
        listen: (event, handler, options) => {
          targets.push(options?.target);
          (listeners[event] ||= []).push(handler);
          return Promise.resolve(() => offs.push(event));
        },
      },
    },
  };
  return { window, calls, listeners, offs, targets };
}

const walkApi = (obj, prefix = '') => Object.entries(obj).flatMap(([key, value]) => (
  typeof value === 'function' ? [`${prefix}${key}`] : walkApi(value, `${prefix}${key}.`)
));
const at = (obj, dotted) => dotted.split('.').reduce((o, k) => o[k], obj);

for (const surface of SURFACES) {
  test(`bridge ${surface.kind}: same objects and methods as the frozen API (tests/fixtures/guppy-api.json)`, async () => {
    const expected = API[surface.kind];
    const { window, calls, listeners, offs, targets } = fakeWindow();
    assert.strictEqual(install(window, surface.location), surface.kind);
    const names = Object.keys(window).filter((k) => k !== '__TAURI__').sort();
    assert.deepStrictEqual(names, Object.keys(expected).sort());
    for (const [name, methods] of Object.entries(expected)) {
      assert.deepStrictEqual(walkApi(window[name]).sort(), methods.map((m) => m.path).sort(), name);
      for (const m of methods.filter((x) => x.kind === 'invoke')) {
        calls.length = 0;
        const args = m.params.map((p, i) => `${p}-${i}`);
        const result = await at(window[name], m.path)(...args);
        assert.strictEqual(calls.length, 1, `${name}.${m.path}`);
        assert.strictEqual(calls[0].command, expectedCommand(m.channel), `${name}.${m.path}`);
        assert.strictEqual(result, calls[0].command);
        assert.deepStrictEqual(calls[0].payload, Object.fromEntries(m.params.map((p, i) => [p, args[i]])), `${name}.${m.path}`);
        if (m.nullable.length) {
          await at(window[name], m.path)();
          assert.ok(m.nullable.every((p) => calls[1].payload[p] === null), `${name}.${m.path} null default`);
        }
      }
      for (const m of methods.filter((x) => x.kind === 'on')) {
        const seen = [];
        const off = at(window[name], m.path)((...a) => seen.push(a));
        assert.strictEqual(typeof off, 'function', `${name}.${m.path}`);
        assert.strictEqual(listeners[m.channel].length >= 1, true, `${name}.${m.path} -> ${m.channel}`);
        listeners[m.channel].at(-1)({ payload: { value: 1 } });
        assert.deepStrictEqual(seen, [NO_PAYLOAD.includes(m.channel) ? [] : [{ value: 1 }]], `${name}.${m.path} payload`);
        await off();
        assert.ok(offs.includes(m.channel), `${name}.${m.path} unsubscribe`);
      }
      assert.ok(targets.every((target) => target === 'ui-2'), 'listeners only hear the events sent to their own view');
    }
  });
}

test('bridge auth: guppyInternal.i18n.get reads auth_info, onChange listens to i18n:changed', async () => {
  const { window, calls } = fakeWindow();
  window.__TAURI__.core.invoke = (command) => { calls.push(command); return Promise.resolve({ i18n: { lang: 'fr' } }); };
  install(window, SURFACES[3].location);
  assert.deepStrictEqual(await window.guppyInternal.i18n.get(), { lang: 'fr' });
  assert.deepStrictEqual(calls, ['auth_info']);
  assert.strictEqual(typeof window.guppyInternal.i18n.onChange(() => {}).ready.then, 'function');
});

test('bridge: rejections stay Error, a missing Tauri rejects instead of throwing', async () => {
  const { window } = fakeWindow();
  window.__TAURI__.core.invoke = () => Promise.reject('unauthorized sender');
  install(window, SURFACES[0].location);
  await assert.rejects(window.guppy.settings.get(), (e) => e instanceof Error && e.message === 'unauthorized sender');
  const bare = {};
  install(bare, SURFACES[0].location);
  await assert.rejects(bare.guppy.tabs.list(), /unavailable/);
});

test('bridge devtools: the inspector commands and events, each to its own command', async () => {
  const { window, calls } = fakeWindow();
  install(window, { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/devtools/devtools.html' });
  assert.deepStrictEqual(Object.keys(window).filter((k) => k !== '__TAURI__').sort(), ['guppyDevtools', 'guppyInternal']);
  assert.deepStrictEqual(walkApi(window.guppyDevtools).sort(), ['clear', 'close', 'domainRule', 'evaluate', 'explain', 'onBudget', 'onConsole', 'onNetwork', 'onState', 'openNative', 'resize', 'setDock', 'snapshot', 'view']);
  await window.guppyDevtools.snapshot();
  await window.guppyDevtools.view('console');
  await window.guppyDevtools.setDock('right');
  await window.guppyDevtools.resize(320);
  await window.guppyDevtools.clear('network');
  await window.guppyDevtools.evaluate('1+1');
  await window.guppyDevtools.domainRule('ads.example', 'block');
  await window.guppyDevtools.explain(7);
  await window.guppyDevtools.openNative();
  await window.guppyDevtools.close();
  assert.deepStrictEqual(calls, [
    { command: 'devtools_snapshot', payload: {} },
    { command: 'devtools_view', payload: { tab: 'console' } },
    { command: 'devtools_set_dock', payload: { dock: 'right' } },
    { command: 'devtools_resize', payload: { size: 320 } },
    { command: 'devtools_clear', payload: { kind: 'network' } },
    { command: 'devtools_eval', payload: { expression: '1+1' } },
    { command: 'devtools_domain_rule', payload: { domain: 'ads.example', action: 'block' } },
    { command: 'devtools_explain', payload: { id: 7 } },
    { command: 'devtools_open_native', payload: {} },
    { command: 'devtools_close', payload: {} },
  ]);
});

test('bridge: page picks the surface from its location', () => {
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/index.html' }), 'ui');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/find/find.html' }), 'find');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/palette/palette.html' }), 'palette');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/clip/toast.html' }), 'toast');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/clip/clip.html' }), 'clip');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/devtools/devtools.html' }), 'devtools');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/menu/menu.html' }), 'menu');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/split/split.html' }), 'split');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/auth/auth.html' }), 'auth');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/permission/permission.html' }), 'permission');
  assert.strictEqual(pick({ protocol: 'guppy:', hostname: 'history', pathname: '/' }), 'internal');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'guppy.localhost', pathname: '/home.html' }), 'internal');
  assert.deepStrictEqual(Object.keys(CHANNELS).sort(), ['auth', 'clip', 'devtools', 'find', 'internal', 'menu', 'palette', 'permission', 'split', 'suggest', 'toast', 'ui']);
});

test('bridge: data-theme on <html> follows theme_get and theme:changed, on every surface', async () => {
  for (const surface of SURFACES) {
    const { window, listeners } = fakeWindow();
    const html = { dataset: {} };
    window.document = { documentElement: html };
    window.__TAURI__.core.invoke = (command) => Promise.resolve(command === 'theme_get' ? 'light' : null);
    install(window, surface.location);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(html.dataset.theme, 'light', surface.kind);
    listeners['theme:changed'][0]({ payload: 'dark' });
    assert.strictEqual(html.dataset.theme, 'dark', surface.kind);
  }
  const html = { dataset: { theme: 'dark' } };
  install({ document: { documentElement: html } }, SURFACES[0].location);
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(html.dataset.theme, 'dark', 'without Tauri the page keeps its theme');
});

test('bridge toast: only the language is reachable, through i18n_get', () => {
  assert.deepStrictEqual(Object.keys(CHANNELS.toast), ['guppyInternal']);
  assert.deepStrictEqual(CHANNELS.toast.guppyInternal.calls, { 'i18n.get': ['i18n_get'] });
  assert.deepStrictEqual(Object.keys(CHANNELS.toast.guppyInternal.events), ['i18n.onChange']);
});

test('bridge clip: the panel commands, the language and the items (list, copy, remove, change), each to its own command', async () => {
  const { window, calls } = fakeWindow();
  install(window, { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/clip/clip.html' });
  assert.deepStrictEqual(Object.keys(window).filter((k) => k !== '__TAURI__').sort(), ['guppyClip', 'guppyInternal']);
  assert.deepStrictEqual(walkApi(window.guppyClip).sort(), ['blur', 'close', 'collapse', 'get', 'move', 'resize']);
  assert.deepStrictEqual(walkApi(window.guppyInternal).sort(), ['clip.copy', 'clip.list', 'clip.onChange', 'clip.remove', 'i18n.get', 'i18n.onChange']);
  await window.guppyClip.move(10, 20);
  await window.guppyClip.resize(300, 200);
  await window.guppyClip.collapse(true);
  await window.guppyClip.blur();
  await window.guppyClip.close();
  assert.deepStrictEqual(calls, [
    { command: 'clip_panel_move', payload: { x: 10, y: 20 } },
    { command: 'clip_panel_resize', payload: { width: 300, height: 200 } },
    { command: 'clip_panel_collapse', payload: { collapsed: true } },
    { command: 'clip_panel_blur', payload: {} },
    { command: 'clip_panel_close', payload: {} },
  ]);
});

test('bridge: a shared theme only ever yields colors and a picture', () => {
  const { skinCss } = require('../../tauri-bridge.js');
  const skin = { mode: 'dark', accent: '#ffffff', veil: 500, image: 'data:image/png;base64,iVBOR' };
  assert.equal(skinCss(null, 'internal', '/home'), '');
  assert.equal(skinCss({ ...skin, accent: 'red;}body{display:none' }, 'internal', '/home'), '');
  assert.ok(!skinCss({ ...skin, image: 'data:image/png;base64,A")}body{x:url("' }, 'internal', '/home').includes('url('));
  assert.ok(skinCss(skin, 'ui', '/index.html').includes('--gp-sun:rgba(255,255,255,1)'));
  assert.ok(skinCss(skin, 'internal', '/home').includes('var(--gp-bg) 95%'));
  assert.ok(skinCss(skin, 'ui', '/index.html').includes('#tabbar,#toolbar'));
  assert.ok(!skinCss(skin, 'internal', '/reader').includes('url('));
  assert.ok(!skinCss(skin, 'find', '/find.html').includes('url('));
});
