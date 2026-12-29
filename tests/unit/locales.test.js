// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert/strict');
const { LANGUAGES, LOCALES, resolveLanguage, createTranslator, messagesFor } = require('../../src/i18n/i18n');

const params = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();

test('languages: English and French, native names', () => {
  assert.deepEqual(LANGUAGES.map((l) => l.code), ['en', 'fr']);
  assert.equal(LANGUAGES[0].name, 'English');
  assert.equal(LANGUAGES[1].name, 'Fran\u00e7ais');
});

test('resolveLanguage: region, case, unknown and missing locales', () => {
  assert.equal(resolveLanguage('fr-FR'), 'fr');
  assert.equal(resolveLanguage('FR'), 'fr');
  assert.equal(resolveLanguage('fr_CA'), 'fr');
  assert.equal(resolveLanguage('en-US'), 'en');
  assert.equal(resolveLanguage('de'), 'en');
  assert.equal(resolveLanguage(undefined), 'en');
  assert.equal(resolveLanguage(42), 'en');
});

test('every language has the same keys and the same parameters as English', () => {
  const ref = LOCALES.en;
  for (const { code } of LANGUAGES) {
    assert.deepEqual(Object.keys(LOCALES[code]).sort(), Object.keys(ref).sort(), code);
    for (const k of Object.keys(ref)) assert.equal(params(LOCALES[code][k]), params(ref[k]), `${code}:${k}`);
  }
});

test('t: parameters, fallback to English, then to the key', () => {
  assert.equal(createTranslator('en')('find.count', { n: 3, total: 7 }), '3 of 7');
  assert.equal(createTranslator('fr')('find.count', { n: 3, total: 7 }), LOCALES.fr['find.count'].replace('{n}', '3').replace('{total}', '7'));
  assert.equal(createTranslator('en')('find.count'), '{n} of {total}');
  assert.equal(createTranslator('xx')('toolbar.back'), 'Back');
  assert.equal(createTranslator('fr')('no.such.key'), 'no.such.key');
  assert.equal(createTranslator('fr')('toString'), 'toString');
  const fr = LOCALES.fr; const saved = fr['toolbar.home']; delete fr['toolbar.home'];
  try { assert.equal(createTranslator('fr')('toolbar.home'), 'Home'); assert.equal(messagesFor('fr')['toolbar.home'], 'Home'); } finally { fr['toolbar.home'] = saved; }
});

const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
const en = LOCALES.en;
const DYNAMIC_KEYS = [...['document', 'script', 'stylesheet', 'image', 'font', 'xhr', 'media', 'other'].map((k) => `devtools.net.kind.${k}`), ...['error', 'warn', 'log'].map((k) => `devtools.con.level.${k}`), ...['progressing', 'paused', 'completed', 'cancelled', 'interrupted'].map((s) => `downloads.state.${s}`), ...['cancel', 'open', 'showInFolder', 'remove'].map((a) => `downloads.${a}`), ...['camera', 'microphone', 'geolocation', 'notifications'].map((k) => `permission.${k}`), ...['default', 'custom', 'blocked'].map((s) => `lock.${s}`), ...['ask', 'allow', 'block'].map((s) => `lock.state.${s}`), ...['tab', 'bookmark', 'history', 'action'].map((g) => `palette.group.${g}`), ...['new-private-window', 'sleep-tabs', 'toggle-theme', 'clear-cache'].map((a) => `palette.keywords.${a}`), ...['new-private-window', 'sleep-tabs', 'clear-cache'].map((a) => `palette.action.${a}`), ...['none', 'one', 'other'].map((k) => `palette.slept.${k}`), ...['light', 'dark'].flatMap((k) => [`palette.action.toggle-theme.${k}`, `palette.theme.${k}`]), ...['offline', 'timeout', 'server', 'signature', 'interrupted', 'install', 'other'].map((k) => `update.error.${k}`), ...['checking', 'upToDate', 'available', 'downloading', 'ready', 'installing', 'off'].map((k) => `settings.update.status.${k}`)];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? (e.name === 'locales' ? [] : walk(p)) : /\.(js|html)$/.test(e.name) ? [p] : [];
});
const sources = [...walk(path.join(ROOT, 'src')), ...fs.readdirSync(path.join(ROOT, 'src-tauri', 'src'), { recursive: true }).filter((f) => f.endsWith('.rs')).map((f) => path.join(ROOT, 'src-tauri', 'src', f)), ...['renderer.js', 'index.html'].map((f) => path.join(ROOT, f))];
const prefixes = [...new Set(Object.keys(en).map((k) => k.split('.')[0]))];
const KEY = new RegExp(`['"\`]((?:${prefixes.join('|')})(?:\\.[A-Za-z0-9]+)+)['"\`]`, 'g');
const used = new Set(DYNAMIC_KEYS);
for (const f of sources) for (const m of fs.readFileSync(f, 'utf8').matchAll(KEY)) if (!/\.(json|js|html|css)$/.test(m[1])) used.add(m[1]);

test('every key used in the code exists in en.json', () => {
  assert.deepEqual([...used].filter((k) => !(k in en)), []);
});

test('every key of en.json is used in the code', () => {
  assert.deepEqual(Object.keys(en).filter((k) => !used.has(k)), []);
});

test('a key missing from French shows the English text', () => {
  const saved = LOCALES.fr['menu.zoom']; delete LOCALES.fr['menu.zoom'];
  try { assert.equal(createTranslator('fr')('menu.zoom'), en['menu.zoom']); } finally { LOCALES.fr['menu.zoom'] = saved; }
});
