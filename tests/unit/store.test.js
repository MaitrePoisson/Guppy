const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createSettings, DEFAULTS } = require('../../src/main/settings');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-store-'));

test('store: missing file -> default (independent copy)', () => {
  const s = new JsonStore(path.join(tmp(), 'a.json'), { x: 1 });
  const d = s.read();
  assert.deepStrictEqual(d, { x: 1 });
  d.x = 2;
  assert.deepStrictEqual(s.read(), { x: 1 });
});

test('store: write then read back, no .tmp leftover, creates the folder', () => {
  const dir = tmp();
  const s = new JsonStore(path.join(dir, 'sub', 'a.json'), []);
  s.write([{ a: 1 }]);
  assert.deepStrictEqual(s.read(), [{ a: 1 }]);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'sub')), ['a.json']);
});

test('store: corrupt file -> default and .bak copy', () => {
  const f = path.join(tmp(), 'a.json');
  fs.writeFileSync(f, '{not json');
  const s = new JsonStore(f, { ok: true });
  assert.deepStrictEqual(s.read(), { ok: true });
  assert.strictEqual(fs.readFileSync(f + '.bak', 'utf8'), '{not json');
});

test('settings: defaults, valid set persists', () => {
  const f = path.join(tmp(), 's.json');
  const st = createSettings(new JsonStore(f, {}));
  assert.deepStrictEqual(st.get(), DEFAULTS);
  st.set({ searchEngine: 'google' });
  st.set({ homepage: 'https://example.com/' });
  const again = createSettings(new JsonStore(f, {})).get();
  assert.deepStrictEqual(again, { searchEngine: 'google', homepage: 'https://example.com/', restoreTabs: true, bookmarksBar: false, autoUpdate: true, language: null, discardAfterMinutes: 30 });
});

test('settings: invalid values and keys rejected, nothing written', () => {
  const f = path.join(tmp(), 's.json');
  const st = createSettings(new JsonStore(f, {}));
  for (const bad of [{ searchEngine: 'bing' }, { homepage: 'javascript:alert(1)' }, { homepage: 'file:///c:/' },
    { homepage: 'abc' }, { homepage: 42 }, { unknown: 1 }, { restoreTabs: 'yes' }, null, 'x', [], { searchEngine: 'google', homepage: 'ftp://x' }]) {
    assert.throws(() => st.set(bad), undefined, JSON.stringify(bad));
  }
  assert.strictEqual(fs.existsSync(f), false);
});

test('settings: invalid stored value ignored in favor of the default', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ searchEngine: 'bing', homepage: 'https://a.b' }));
  assert.deepStrictEqual(createSettings(new JsonStore(f, {})).get(), { searchEngine: 'duckduckgo', homepage: 'https://a.b', restoreTabs: true, bookmarksBar: false, autoUpdate: true, language: null, discardAfterMinutes: 30 });
});
