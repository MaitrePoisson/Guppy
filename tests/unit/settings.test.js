const test = require('node:test');
const assert = require('node:assert/strict');
const { createSettings } = require('../../src/main/settings');

const make = (initial) => { let data = initial; return { read: () => data, write: (d) => { data = d; }, get data() { return data; } }; };

test('language: null by default, valid values accepted, invalid refused', () => {
  const s = createSettings(make({}));
  assert.equal(s.get().language, null);
  assert.equal(s.set({ language: 'fr' }).language, 'fr');
  assert.equal(s.get().language, 'fr');
  assert.equal(s.set({ language: null }).language, null);
  for (const bad of ['xx', '', 5, undefined]) assert.throws(() => s.set({ language: bad }), /invalid value for language/);
  assert.equal(s.get().language, null);
});

test('language: an invalid stored value is ignored, other settings kept', () => {
  const s = createSettings(make({ language: 'klingon', searchEngine: 'google' }));
  assert.equal(s.get().language, null);
  assert.equal(s.get().searchEngine, 'google');
  assert.equal(createSettings(make({ language: 'fr' })).get().language, 'fr');
});
