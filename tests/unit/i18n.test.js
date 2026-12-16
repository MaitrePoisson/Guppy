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
