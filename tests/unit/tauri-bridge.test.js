const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const { CHANNELS, pick, install } = require('../../tauri-bridge');

const ROOT = path.join(__dirname, '..', '..');
const COMMAND_EXCEPTIONS = {
  'tabs:navigate': 'nav_go',
  'tabs:action': 'nav_action',
  'internal:openUrl': 'nav_open_url',
  'find:i18n': 'i18n_get',
};

const NO_PAYLOAD = ['bookmarks:changed', 'ui:focus-omnibox', 'downloads:changed', 'history:changed', 'find:focus'];

const SURFACES = [
  { kind: 'ui', file: 'preload.js', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/index.html' } },
  { kind: 'internal', file: 'src/internal/internal-preload.js', location: { protocol: 'guppy:', hostname: 'home', pathname: '/' } },
  { kind: 'find', file: 'src/find/find-preload.js', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/find/find.html' } },
  { kind: 'auth', file: 'src/auth/auth-preload.js', location: { protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/auth/auth.html' } },
];

const children = (node) => Object.values(node).flatMap((v) => (Array.isArray(v) ? v : [v])).filter((v) => v && typeof v.type === 'string');

function descendants(node, found = []) {
  found.push(node);
  children(node).forEach((child) => descendants(child, found));
  return found;
}

function readPreload(file) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const program = acorn.parse(source, { ecmaVersion: 'latest' });
  const declared = {};
  descendants(program).filter((n) => n.type === 'VariableDeclarator').forEach((d) => { declared[d.id.name] = d.init; });
  const resolve = (node) => (node.type === 'Identifier' && declared[node.name] ? declared[node.name] : node);
  const exposed = {};
  const methods = (objectNode, prefix, out) => {
    for (const prop of objectNode.properties) {
      if (prop.type === 'SpreadElement') {
        const mapCall = prop.argument.arguments[0];
        const inner = mapCall.arguments[0].body.elements[1];
        for (const action of mapCall.callee.object.elements) {
          out.push(describe(`${prefix}.${action.value}`, inner, source, action.value));
        }
        continue;
      }
      const value = resolve(prop.value);
      const name = prefix ? `${prefix}.${prop.key.name}` : prop.key.name;
      if (value.type === 'ObjectExpression') methods(value, name, out);
      else out.push(describe(name, value, source));
    }
    return out;
  };
  for (const call of descendants(program)) {
    const callee = call.type === 'CallExpression' && call.callee;
    if (callee && callee.type === 'MemberExpression' && callee.property.name === 'exposeInMainWorld') {
      exposed[call.arguments[0].value] = methods(call.arguments[1], '', []);
    }
  }
  return exposed;
}

function describe(name, fn, source, action) {
  const path = name.replace(/^\./, '');
  const calls = descendants(fn).filter((n) => n.type === 'CallExpression' && n.arguments.length);
  const call = calls.find((c) => c.callee.type === 'MemberExpression' && ['invoke', 'on'].includes(c.callee.property.name))
    || calls.find((c) => c.callee.type === 'Identifier' && c.callee.name === 'on');
  const arg = call && call.arguments[0];
  const channel = arg && (arg.type === 'Literal' ? arg.value : arg.quasis.map((q) => q.value.cooked).join(action));
  const kind = !call ? 'other' : call.callee.property && call.callee.property.name === 'invoke' ? 'invoke' : 'on';
  const nullable = [...source.slice(fn.start, fn.end).matchAll(/(\w+) \?\? null/g)].map((m) => m[1]);
  return { path: name, params: fn.params.map((p) => p.name), channel, kind, nullable };
}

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
  test(`bridge ${surface.kind}: same objects and methods as ${surface.file}`, async () => {
    const expected = readPreload(surface.file);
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

test('bridge auth: guppyInternal.i18n.get reads auth_info, onChange does nothing', async () => {
  const { window, calls } = fakeWindow();
  window.__TAURI__.core.invoke = (command) => { calls.push(command); return Promise.resolve({ i18n: { lang: 'fr' } }); };
  install(window, SURFACES[3].location);
  assert.deepStrictEqual(await window.guppyInternal.i18n.get(), { lang: 'fr' });
  assert.deepStrictEqual(calls, ['auth_info']);
  assert.strictEqual(window.guppyInternal.i18n.onChange(() => {}), undefined);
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

test('bridge: page picks the surface from its location', () => {
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/index.html' }), 'ui');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/find/find.html' }), 'find');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'tauri.localhost', pathname: '/src/auth/auth.html' }), 'auth');
  assert.strictEqual(pick({ protocol: 'guppy:', hostname: 'history', pathname: '/' }), 'internal');
  assert.strictEqual(pick({ protocol: 'http:', hostname: 'guppy.localhost', pathname: '/home.html' }), 'internal');
  assert.deepStrictEqual(Object.keys(CHANNELS).sort(), ['auth', 'find', 'internal', 'ui']);
});
