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

test('bookmarksBar: false by default, booleans only, invalid stored value ignored', () => {
  const s = createSettings(make({}));
  assert.equal(s.get().bookmarksBar, false);
  assert.equal(s.set({ bookmarksBar: true }).bookmarksBar, true);
  for (const bad of ['true', 1, null, undefined]) assert.throws(() => s.set({ bookmarksBar: bad }), /invalid value for bookmarksBar/);
  assert.equal(s.get().bookmarksBar, true);
  assert.equal(createSettings(make({ bookmarksBar: 'yes' })).get().bookmarksBar, false);
});

test('autoUpdate: true by default, booleans only, invalid stored value ignored', () => {
  const s = createSettings(make({}));
  assert.equal(s.get().autoUpdate, true);
  assert.equal(s.set({ autoUpdate: false }).autoUpdate, false);
  assert.equal(s.get().autoUpdate, false);
  for (const bad of ['false', 0, null, undefined]) assert.throws(() => s.set({ autoUpdate: bad }), /invalid value for autoUpdate/);
  assert.equal(createSettings(make({ autoUpdate: 'no' })).get().autoUpdate, true);
});

test('discardAfterMinutes: 30 by default, integers from 0 to 1440, invalid stored value ignored', () => {
  const s = createSettings(make({}));
  assert.equal(s.get().discardAfterMinutes, 30);
  for (const ok of [0, 1, 1440]) assert.equal(s.set({ discardAfterMinutes: ok }).discardAfterMinutes, ok);
  for (const bad of [-1, 1441, 1.5, '5', null, NaN]) assert.throws(() => s.set({ discardAfterMinutes: bad }), /invalid value for discardAfterMinutes/);
  assert.equal(createSettings(make({ discardAfterMinutes: 5000 })).get().discardAfterMinutes, 30);
});
