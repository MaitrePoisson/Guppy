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
  assert.equal(createTranslator('en')('tabs.n', { n: 3 }), 'Tab 3');
  assert.equal(createTranslator('fr')('tabs.n', { n: 3 }), LOCALES.fr['tabs.n'].replace('{n}', '3'));
  assert.equal(createTranslator('en')('tabs.n'), 'Tab {n}'); // missing parameter left visible
  assert.equal(createTranslator('xx')('toolbar.back'), 'Back'); // unknown language -> English
  assert.equal(createTranslator('fr')('no.such.key'), 'no.such.key');
  assert.equal(createTranslator('fr')('toString'), 'toString'); // no prototype keys
  // key missing from a language: English text
  const fr = LOCALES.fr; const saved = fr['toolbar.home']; delete fr['toolbar.home'];
  try { assert.equal(createTranslator('fr')('toolbar.home'), 'Home'); assert.equal(messagesFor('fr')['toolbar.home'], 'Home'); } finally { fr['toolbar.home'] = saved; }
});

// ---- Keys used in the code <-> keys of en.json ----
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..', '..');
const en = LOCALES.en;
// Keys built at run time (never written whole in the code): list them here so they count as used (guppy://downloads: states and buttons; menu.fullscreen, tabs.closeOthers, tabs.duplicate and ctx.copyImage are only used by the Rust menu tables).
const DYNAMIC_KEYS = [...['progressing', 'paused', 'completed', 'cancelled', 'interrupted'].map((s) => `downloads.state.${s}`), ...['cancel', 'open', 'showInFolder', 'remove'].map((a) => `downloads.${a}`), 'menu.fullscreen', 'tabs.closeOthers', 'tabs.duplicate', 'ctx.copyImage'];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  return e.isDirectory() ? (e.name === 'locales' ? [] : walk(p)) : /\.(js|html)$/.test(e.name) ? [p] : [];
});
const sources = [...walk(path.join(ROOT, 'src')), ...['main.js', 'renderer.js', 'preload.js', 'index.html'].map((f) => path.join(ROOT, f))];
const prefixes = [...new Set(Object.keys(en).map((k) => k.split('.')[0]))];
// A key is a quoted string "prefix.word(.word)*" (data-i18n*="…", t('…'), label: '…'); file names such as bookmarks.json are not keys.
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

test('invalid language or corrupted settings.json: the system language, no exception', () => {
  const os = require('node:os');
  const { JsonStore } = require('../../src/main/store');
  const { createSettings } = require('../../src/main/settings');
  const { createI18n } = require('../../src/main/i18n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-i18n-'));
  try {
    const file = path.join(dir, 'settings.json');
    const contents = ['{"language":"klingon"}', '{"language":42}', '{"language":["fr"]}', '{not json', '', 'null', '[]', '"fr"', '{"language":"fr"}'];
    const expected = ['fr', 'fr', 'fr', 'fr', 'fr', 'fr', 'fr', 'fr', 'fr'];
    contents.forEach((text, i) => {
      fs.writeFileSync(file, text);
      const i18n = createI18n({ settings: createSettings(new JsonStore(file, {})), getLocale: () => 'fr-FR' });
      assert.equal(i18n.current(), expected[i], text);
      assert.equal(i18n.t('toolbar.back'), LOCALES.fr['toolbar.back'], text);
    });
    // system language unknown: English
    fs.writeFileSync(file, '{"language":"klingon"}');
    assert.equal(createI18n({ settings: createSettings(new JsonStore(file, {})), getLocale: () => 'de-DE' }).current(), 'en');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
