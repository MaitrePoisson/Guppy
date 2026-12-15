const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createSettings, DEFAULTS } = require('../../src/main/settings');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-store-'));

test('store : fichier absent → défaut (copie indépendante)', () => {
  const s = new JsonStore(path.join(tmp(), 'a.json'), { x: 1 });
  const d = s.read();
  assert.deepStrictEqual(d, { x: 1 });
  d.x = 2;
  assert.deepStrictEqual(s.read(), { x: 1 });
});

test('store : écriture puis relecture, sans résidu .tmp, crée le dossier', () => {
  const dir = tmp();
  const s = new JsonStore(path.join(dir, 'sub', 'a.json'), []);
  s.write([{ a: 1 }]);
  assert.deepStrictEqual(s.read(), [{ a: 1 }]);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'sub')), ['a.json']);
});

test('store : fichier corrompu → défaut et copie .bak', () => {
  const f = path.join(tmp(), 'a.json');
  fs.writeFileSync(f, '{pas du json');
  const s = new JsonStore(f, { ok: true });
  assert.deepStrictEqual(s.read(), { ok: true });
  assert.strictEqual(fs.readFileSync(f + '.bak', 'utf8'), '{pas du json');
});

test('settings : défauts, set valide et persiste', () => {
  const f = path.join(tmp(), 's.json');
  const st = createSettings(new JsonStore(f, {}));
  assert.deepStrictEqual(st.get(), DEFAULTS);
  st.set({ searchEngine: 'google' });
  st.set({ homepage: 'https://example.com/' });
  const again = createSettings(new JsonStore(f, {})).get();
  assert.deepStrictEqual(again, { searchEngine: 'google', homepage: 'https://example.com/', restoreTabs: true });
});

test('settings : valeurs et clés invalides refusées, rien d\'écrit', () => {
  const f = path.join(tmp(), 's.json');
  const st = createSettings(new JsonStore(f, {}));
  for (const bad of [{ searchEngine: 'bing' }, { homepage: 'javascript:alert(1)' }, { homepage: 'file:///c:/' },
    { homepage: 'abc' }, { homepage: 42 }, { inconnu: 1 }, { restoreTabs: 'oui' }, null, 'x', [], { searchEngine: 'google', homepage: 'ftp://x' }]) {
    assert.throws(() => st.set(bad), undefined, JSON.stringify(bad));
  }
  assert.strictEqual(fs.existsSync(f), false);
});

test('settings : valeur stockée invalide ignorée au profit du défaut', () => {
  const f = path.join(tmp(), 's.json');
  fs.writeFileSync(f, JSON.stringify({ searchEngine: 'bing', homepage: 'https://a.b' }));
  assert.deepStrictEqual(createSettings(new JsonStore(f, {})).get(), { searchEngine: 'duckduckgo', homepage: 'https://a.b', restoreTabs: true });
});
