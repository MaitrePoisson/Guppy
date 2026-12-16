const test = require('node:test');
const assert = require('node:assert');
// find.js imports electron (through security.js): replaced by a stub to test the pure functions.
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: { shell: {} } };
const { normalizeQuery, formatCount } = require('../../src/main/find');
const { createTranslator } = require('../../src/i18n/i18n');

test('normalizeQuery: trims, empties, bounds the length', () => {
  assert.strictEqual(normalizeQuery('  guppy '), 'guppy');
  assert.strictEqual(normalizeQuery('   '), '');
  assert.strictEqual(normalizeQuery(''), '');
  assert.strictEqual(normalizeQuery(undefined), '');
  assert.strictEqual(normalizeQuery(42), '');
  assert.strictEqual(normalizeQuery('a'.repeat(500)).length, 200);
});

test('formatCount: "n of N", "0 of 0" without result, nothing before a search', () => {
  const en = createTranslator('en');
  assert.strictEqual(formatCount({ active: 2, matches: 3 }, en), '2 of 3');
  assert.strictEqual(formatCount({ active: 0, matches: 0 }, en), '0 of 0');
  assert.strictEqual(formatCount(null, en), '');
  assert.strictEqual(formatCount({ active: 1, matches: 4 }, createTranslator('fr')), '1 sur 4');
});
