const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createHistory, isRecordable } = require('../../src/main/history');

const make = () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-hi-')), 'history.json');
  return { file, h: createHistory(new JsonStore(file, [])) };
};

test('historique : seuls http(s) et file sont enregistrés', () => {
  const { h } = make();
  for (const u of ['guppy://home', 'javascript:alert(1)', 'data:text/html,x', 'chrome-error://chromewebdata/', '', null]) assert.strictEqual(h.add(u, 't'), false);
  assert.strictEqual(h.add('https://a.test/', 'A'), true);
  assert.strictEqual(h.add('file:///C:/x.html', 'X'), true);
  assert.strictEqual(h.add('HTTP://b.test/', 'B'), true);
  assert.deepStrictEqual(h.list().map((e) => e.url), ['HTTP://b.test/', 'file:///C:/x.html', 'https://a.test/']);
  assert.strictEqual(isRecordable('ftp://a.test/'), false);
});

test('historique : dédoublonnage consécutif seulement, plus récent en premier, champs du contrat', () => {
  const { h } = make();
  h.add('https://a.test/', 'A', 1000);
  assert.strictEqual(h.add('https://a.test/', 'A', 2000), false); // rechargement
  h.add('https://b.test/', 'B', 3000);
  assert.strictEqual(h.add('https://a.test/', 'A', 4000), true); // non consécutif : nouvelle visite
  const items = h.list();
  assert.deepStrictEqual(items.map((e) => [e.url, e.visitedAt]), [['https://a.test/', 4000], ['https://b.test/', 3000], ['https://a.test/', 1000]]);
  assert.deepStrictEqual(Object.keys(items[0]).sort(), ['id', 'title', 'url', 'visitedAt']);
});

test('historique : titre de repli, tronqué, et mis à jour après coup', () => {
  const { h } = make();
  h.add('https://a.test/', '   ');
  assert.strictEqual(h.list()[0].title, 'https://a.test/');
  assert.strictEqual(h.setTitle('https://a.test/', 'x'.repeat(500)), true);
  assert.strictEqual(h.list()[0].title.length, 200);
  assert.strictEqual(h.setTitle('https://a.test/', 'Titre'), true);
  assert.strictEqual(h.setTitle('https://a.test/', 'Titre'), false); // inchangé
  assert.strictEqual(h.setTitle('https://inconnu.test/', 'Z'), false);
  assert.strictEqual(h.list()[0].title, 'Titre');
});

test('historique : filtre insensible à la casse sur titre et URL', () => {
  const { h } = make();
  h.add('https://a.test/chats', 'Les Poissons');
  h.add('https://b.test/', 'Autre');
  assert.strictEqual(h.list('poisson').length, 1);
  assert.strictEqual(h.list('B.TEST').length, 1);
  assert.strictEqual(h.list('  ').length, 2);
  assert.strictEqual(h.list('zzz').length, 0);
  assert.strictEqual(h.list(42).length, 2);
});

test('historique : suppression d\'une entrée, vidage, plafond de 5000', () => {
  const { h, file } = make();
  h.add('https://a.test/', 'A');
  h.add('https://b.test/', 'B');
  const [b] = h.list();
  assert.strictEqual(h.remove(b.id), true);
  assert.strictEqual(h.remove(b.id), false);
  assert.strictEqual(h.get(b.id), undefined);
  assert.deepStrictEqual(h.list().map((e) => e.url), ['https://a.test/']);
  h.clear();
  assert.strictEqual(h.list().length, 0);
  fs.writeFileSync(file, JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: 'i' + i, title: 't', url: 'https://x.test/' + i, visitedAt: i }))));
  h.add('https://nouveau.test/', 'N');
  assert.strictEqual(h.list().length, 5000);
  assert.strictEqual(h.list()[0].url, 'https://nouveau.test/');
  assert.strictEqual(h.list().at(-1).url, 'https://x.test/4998'); // la plus ancienne (fin de liste) est sortie
});

test('historique : fichier corrompu ou entrées invalides ignorés', () => {
  const { h, file } = make();
  fs.writeFileSync(file, JSON.stringify([null, { id: 'a', title: 't', url: 'guppy://x', visitedAt: 1 }, { id: 'b', title: 't', url: 'https://ok.test/', visitedAt: 1 }, { title: 't', url: 'https://noid.test/', visitedAt: 1 }]));
  assert.deepStrictEqual(h.list().map((e) => e.id), ['b']);
  fs.writeFileSync(file, '{pas du json');
  assert.deepStrictEqual(h.list(), []);
});

test('historique : une entrée sans titre est lisible et filtrable', () => {
  const { h, file } = make();
  fs.writeFileSync(file, JSON.stringify([{ id: 'a', url: 'https://a.test/', visitedAt: 1 }]));
  assert.strictEqual(h.list('a.test').length, 1);
  assert.strictEqual(h.list()[0].title, 'https://a.test/');
});
