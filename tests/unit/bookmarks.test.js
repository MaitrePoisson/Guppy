const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createBookmarks, isBookmarkable } = require('../../src/main/bookmarks');

const make = () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bm-')), 'bookmarks.json');
  return { file, bm: createBookmarks(new JsonStore(file, [])) };
};

test('favoris : bascule ajoute puis retire, unicité par URL', () => {
  const { bm } = make();
  assert.strictEqual(bm.toggle('https://a.test/', 'A'), true);
  assert.strictEqual(bm.has('https://a.test/'), true);
  assert.strictEqual(bm.list().length, 1);
  assert.strictEqual(bm.toggle('https://a.test/', 'A bis'), false);
  assert.strictEqual(bm.has('https://a.test/'), false);
  assert.strictEqual(bm.list().length, 0);
});

test('favoris : plus récent en premier, champs du contrat, titre de repli', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', 'A');
  bm.toggle('http://x.test/p', '   ');
  const [b, a] = bm.list();
  assert.strictEqual(b.url, 'http://x.test/p');
  assert.strictEqual(b.title, 'http://x.test/p');
  assert.strictEqual(a.title, 'A');
  assert.deepStrictEqual(Object.keys(a).sort(), ['addedAt', 'id', 'title', 'url']);
  assert.notStrictEqual(a.id, b.id);
});

test('favoris : persistance, suppression par id, id inconnu ignoré', () => {
  const { file, bm } = make();
  bm.toggle('https://a.test/', 'A');
  const again = createBookmarks(new JsonStore(file, []));
  assert.strictEqual(again.list().length, 1);
  assert.strictEqual(again.remove('inconnu'), false);
  assert.strictEqual(again.remove(again.list()[0].id), true);
  assert.deepStrictEqual(createBookmarks(new JsonStore(file, [])).list(), []);
});

test('favoris : URL non favorisable refusée, fichier corrompu ou entrées invalides ignorés', () => {
  const { file, bm } = make();
  for (const u of ['guppy://home', 'javascript:alert(1)', 'ftp://x', 'file:///x.html', '', null, 'https://x/' + 'a'.repeat(3000)]) {
    assert.throws(() => bm.toggle(u, 't'), /non favorisable/, String(u).slice(0, 20));
    assert.strictEqual(isBookmarkable(u), false);
  }
  fs.writeFileSync(file, '{ pas du json');
  assert.deepStrictEqual(bm.list(), []);
  fs.writeFileSync(file, JSON.stringify([{ id: 'ok', title: 't', url: 'https://ok.test/' }, { id: 1, url: 'https://x/' }, { id: 'js', url: 'javascript:1' }, null]));
  assert.deepStrictEqual(bm.list().map((b) => b.id), ['ok']);
});
