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
const titles = (nodes) => nodes.map((n) => (n.children ? [n.title, titles(n.children)] : n.title));

test('bookmarks: toggle adds then removes, unique per URL', () => {
  const { bm } = make();
  assert.strictEqual(bm.toggle('https://a.test/', 'A'), true);
  assert.strictEqual(bm.has('https://a.test/'), true);
  assert.strictEqual(bm.list().length, 1);
  assert.strictEqual(bm.toggle('https://a.test/', 'A again'), false);
  assert.strictEqual(bm.has('https://a.test/'), false);
  assert.strictEqual(bm.list().length, 0);
});

test('bookmarks: toggle appends at the end of the root, contract fields, fallback title', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', 'A');
  bm.toggle('http://x.test/p', '   ');
  const [a, b] = bm.list();
  assert.strictEqual(a.url, 'https://a.test/');
  assert.strictEqual(b.title, 'http://x.test/p');
  assert.deepStrictEqual(Object.keys(a).sort(), ['addedAt', 'id', 'parentId', 'title', 'type', 'url']);
  assert.strictEqual(a.type, 'bookmark');
  assert.strictEqual(a.parentId, null);
  assert.notStrictEqual(a.id, b.id);
});

test('bookmarks: title is trimmed and cut to 200 characters', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', '  ' + 'x'.repeat(300));
  assert.strictEqual(bm.list()[0].title.length, 200);
  const f = bm.addFolder('y'.repeat(250));
  assert.strictEqual(f.title.length, 200);
  bm.rename(f.id, 'z'.repeat(250));
  assert.strictEqual(bm.tree().find((n) => n.id === f.id).title.length, 200);
});

test('bookmarks: persistence, removal by id, unknown id ignored', () => {
  const { file, bm } = make();
  bm.toggle('https://a.test/', 'A');
  const again = createBookmarks(new JsonStore(file, []));
  assert.strictEqual(again.list().length, 1);
  assert.strictEqual(again.remove('unknown'), false);
  assert.strictEqual(again.remove(again.list()[0].id), true);
  assert.deepStrictEqual(createBookmarks(new JsonStore(file, [])).list(), []);
});

test('bookmarks: non-bookmarkable URL rejected, corrupt file or invalid entries ignored', () => {
  const { file, bm } = make();
  for (const u of ['guppy://home', 'javascript:alert(1)', 'ftp://x', 'file:///x.html', '', null, 'https://x/' + 'a'.repeat(3000)]) {
    assert.throws(() => bm.toggle(u, 't'), /not bookmarkable/, String(u).slice(0, 20));
    assert.strictEqual(isBookmarkable(u), false);
  }
  fs.writeFileSync(file, '{ not json');
  assert.deepStrictEqual(bm.list(), []);
  fs.writeFileSync(file, JSON.stringify([{ id: 'ok', title: 't', url: 'https://ok.test/' }, { id: 1, url: 'https://x/' }, { id: 'js', url: 'javascript:1' }, { id: 'f', type: 'folder', title: '  ' }, null]));
  assert.deepStrictEqual(bm.list().map((b) => b.id), ['ok']);
  assert.deepStrictEqual(bm.tree().map((b) => b.id), ['ok']);
});

test('bookmarks: old format (no type/parentId) reads as root bookmarks and is not rewritten', () => {
  const { file, bm } = make();
  const old = JSON.stringify([{ id: 'n', title: 'New', url: 'https://n.test/', addedAt: 2 }, { id: 'o', title: 'Old', url: 'https://o.test/', addedAt: 1 }]);
  fs.writeFileSync(file, old);
  const t = bm.tree();
  assert.deepStrictEqual(t.map((n) => [n.id, n.type, n.parentId, n.title]), [['n', 'bookmark', null, 'New'], ['o', 'bookmark', null, 'Old']]);
  assert.strictEqual(bm.has('https://o.test/'), true);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), old); // reading never writes
  bm.toggle('https://z.test/', 'Z'); // the first change writes the normalized form, without loss
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(saved.map((i) => [i.id, i.type, i.parentId]), [['n', 'bookmark', null], ['o', 'bookmark', null], [saved[2].id, 'bookmark', null]]);
});

test('bookmarks: folders, tree shape and flat list in tree order', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', 'A');
  const f = bm.addFolder('Work');
  const sub = bm.addFolder('Sub', f.id);
  bm.toggle('https://b.test/', 'B');
  const b = bm.list().find((x) => x.title === 'B');
  bm.move(b.id, sub.id, 0);
  assert.deepStrictEqual(titles(bm.tree()), ['A', ['Work', [['Sub', ['B']]]]]);
  assert.deepStrictEqual(bm.list().map((x) => x.title), ['A', 'B']);
  assert.strictEqual(bm.tree()[1].type, 'folder');
  assert.strictEqual(bm.has('https://b.test/'), true); // has() looks inside folders
});

test('bookmarks: rename, refused on empty title or unknown id', () => {
  const { bm } = make();
  const f = bm.addFolder('Old');
  assert.strictEqual(bm.rename(f.id, '  New  '), true);
  assert.strictEqual(bm.tree()[0].title, 'New');
  assert.throws(() => bm.rename(f.id, '   '), /empty title/);
  assert.throws(() => bm.rename(f.id, 5), /empty title/);
  assert.throws(() => bm.rename('nope', 'x'), /unknown item/);
  assert.throws(() => bm.addFolder(''), /empty title/);
  assert.strictEqual(bm.tree()[0].title, 'New');
});

test('bookmarks: move reorders among siblings and clamps the index', () => {
  const { bm } = make();
  ['a', 'b', 'c'].forEach((n) => bm.toggle(`https://${n}.test/`, n));
  const [a, b, c] = bm.list();
  bm.move(c.id, null, 0);
  assert.deepStrictEqual(bm.list().map((x) => x.title), ['c', 'a', 'b']);
  bm.move(c.id, null, 99);
  assert.deepStrictEqual(bm.list().map((x) => x.title), ['a', 'b', 'c']);
  bm.move(a.id, null, 1);
  assert.deepStrictEqual(bm.list().map((x) => x.title), ['b', 'a', 'c']);
  bm.move(b.id, null, -4); // out of range: appended
  assert.deepStrictEqual(bm.list().map((x) => x.title), ['a', 'c', 'b']);
});

test('bookmarks: move into a folder, between folders and back to the root', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', 'A');
  const f1 = bm.addFolder('F1');
  const f2 = bm.addFolder('F2');
  const a = bm.list()[0];
  bm.move(a.id, f1.id, 0);
  assert.deepStrictEqual(titles(bm.tree()), [['F1', ['A']], ['F2', []]]);
  bm.move(a.id, f2.id, 0);
  assert.deepStrictEqual(titles(bm.tree()), [['F1', []], ['F2', ['A']]]);
  bm.move(a.id, null, 0);
  assert.deepStrictEqual(titles(bm.tree()), ['A', ['F1', []], ['F2', []]]);
});

test('bookmarks: move refuses an unknown parent, a bookmark as parent, a folder into itself or a descendant', () => {
  const { bm } = make();
  bm.toggle('https://a.test/', 'A');
  const f = bm.addFolder('F');
  const g = bm.addFolder('G', f.id);
  const a = bm.list()[0];
  assert.throws(() => bm.move(a.id, 'nope', 0), /unknown item/);
  assert.throws(() => bm.move(a.id, a.id, 0), /not a folder/);
  assert.throws(() => bm.addFolder('X', a.id), /not a folder/);
  assert.throws(() => bm.addFolder('X', 'nope'), /unknown item/);
  assert.throws(() => bm.move('nope', null, 0), /unknown item/);
  assert.throws(() => bm.move(f.id, f.id, 0), /into itself/);
  assert.throws(() => bm.move(f.id, g.id, 0), /into itself/);
  assert.deepStrictEqual(titles(bm.tree()), ['A', ['F', [['G', []]]]]); // nothing changed
});

test('bookmarks: depth limited to 5, also for a moved folder with content', () => {
  const { bm } = make();
  let parent = null;
  for (let i = 1; i <= 5; i++) parent = bm.addFolder('d' + i, parent?.id ?? null);
  assert.throws(() => bm.addFolder('d6', parent.id), /too deep/);
  const loose = bm.addFolder('loose');
  bm.toggle('https://a.test/', 'A');
  bm.move(bm.list()[0].id, loose.id, 0);
  assert.throws(() => bm.move(loose.id, parent.id, 0), /too deep/); // loose + its bookmark = 2 levels under d5
  const lone = bm.addFolder('lone');
  assert.throws(() => bm.move(lone.id, parent.id, 0), /too deep/);
  const d4 = bm.tree()[0].children[0].children[0].children[0];
  assert.strictEqual(bm.move(lone.id, d4.id, 0), true); // depth 5: allowed
});

test('bookmarks: removing a folder removes its whole content', () => {
  const { bm } = make();
  bm.toggle('https://keep.test/', 'keep');
  const f = bm.addFolder('F');
  const g = bm.addFolder('G', f.id);
  bm.toggle('https://in.test/', 'in');
  bm.move(bm.list().find((x) => x.title === 'in').id, g.id, 0);
  assert.strictEqual(bm.remove(f.id), true);
  assert.deepStrictEqual(titles(bm.tree()), ['keep']);
  assert.strictEqual(bm.has('https://in.test/'), false);
});

test('bookmarks: toggle off removes a bookmark that lives in a folder', () => {
  const { bm } = make();
  const f = bm.addFolder('F');
  bm.toggle('https://a.test/', 'A');
  bm.move(bm.list()[0].id, f.id, 0);
  assert.strictEqual(bm.toggle('https://a.test/', 'A'), false);
  assert.deepStrictEqual(titles(bm.tree()), [['F', []]]);
});

test('bookmarks: capped at 5000 items', () => {
  const { file, bm } = make();
  const items = Array.from({ length: 5000 }, (_, i) => ({ id: 'i' + i, type: 'bookmark', title: 't', url: `https://h${i}.test/`, parentId: null, addedAt: 1 }));
  fs.writeFileSync(file, JSON.stringify(items));
  assert.throws(() => bm.toggle('https://more.test/', 'm'), /too many/);
  assert.throws(() => bm.addFolder('more'), /too many/);
  assert.strictEqual(bm.remove('i0'), true);
  assert.strictEqual(bm.toggle('https://more.test/', 'm'), true);
});

test('bookmarks: a damaged file (orphan, cycle, too deep, non-folder parent) falls back to the root', () => {
  const { file, bm } = make();
  const it = (id, type, parentId, extra = {}) => ({ id, type, title: id, parentId, url: type === 'bookmark' ? `https://${id}.test/` : undefined, ...extra });
  const chain = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'].map((id, i, a) => it(id, 'folder', i ? a[i - 1] : null));
  fs.writeFileSync(file, JSON.stringify([
    it('orphan', 'bookmark', 'ghost'), it('b', 'bookmark', null), it('under-b', 'bookmark', 'b'),
    it('x', 'folder', 'y'), it('y', 'folder', 'x'), ...chain,
  ]));
  const t = bm.tree();
  const roots = t.map((n) => n.id);
  assert.ok(roots.includes('orphan') && roots.includes('under-b') && roots.includes('b'));
  assert.ok(roots.includes('x') || roots.includes('y')); // the cycle is broken, nothing is lost
  assert.strictEqual(bm.list().length, 3);
  assert.ok(roots.includes('c1') && roots.includes('c6')); // the 6th level of the chain is pulled up to the root
});

test('bookmarks: onChange fires once per successful write, never on a refused one', () => {
  const { bm } = make();
  let n = 0;
  bm.onChange(() => n++);
  bm.toggle('https://a.test/', 'A');
  const f = bm.addFolder('F');
  bm.rename(f.id, 'G');
  bm.move(bm.list()[0].id, f.id, 0);
  bm.remove(f.id);
  assert.strictEqual(n, 5);
  assert.throws(() => bm.rename('nope', 'x'));
  assert.strictEqual(n, 5);
});
