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

test('history: only http(s) and file are recorded', () => {
  const { h } = make();
  for (const u of ['guppy://home', 'javascript:alert(1)', 'data:text/html,x', 'chrome-error://chromewebdata/', '', null]) assert.strictEqual(h.add(u, 't'), false);
  assert.strictEqual(h.add('https://a.test/', 'A'), true);
  assert.strictEqual(h.add('file:///C:/x.html', 'X'), true);
  assert.strictEqual(h.add('HTTP://b.test/', 'B'), true);
  assert.deepStrictEqual(h.list().map((e) => e.url), ['HTTP://b.test/', 'file:///C:/x.html', 'https://a.test/']);
  assert.strictEqual(isRecordable('ftp://a.test/'), false);
});

test('history: only consecutive duplicates are dropped, newest first, contract fields', () => {
  const { h } = make();
  h.add('https://a.test/', 'A', 1000);
  assert.strictEqual(h.add('https://a.test/', 'A', 2000), false); // reload
  h.add('https://b.test/', 'B', 3000);
  assert.strictEqual(h.add('https://a.test/', 'A', 4000), true); // non-consecutive: new visit
  const items = h.list();
  assert.deepStrictEqual(items.map((e) => [e.url, e.visitedAt]), [['https://a.test/', 4000], ['https://b.test/', 3000], ['https://a.test/', 1000]]);
  assert.deepStrictEqual(Object.keys(items[0]).sort(), ['id', 'title', 'url', 'visitedAt']);
});

test('history: fallback title, truncated, and updated afterwards', () => {
  const { h } = make();
  h.add('https://a.test/', '   ');
  assert.strictEqual(h.list()[0].title, 'https://a.test/');
  assert.strictEqual(h.setTitle('https://a.test/', 'x'.repeat(500)), true);
  assert.strictEqual(h.list()[0].title.length, 200);
  assert.strictEqual(h.setTitle('https://a.test/', 'Title'), true);
  assert.strictEqual(h.setTitle('https://a.test/', 'Title'), false); // unchanged
  assert.strictEqual(h.setTitle('https://unknown.test/', 'Z'), false);
  assert.strictEqual(h.list()[0].title, 'Title');
});

test('history: case-insensitive filter on title and URL', () => {
  const { h } = make();
  h.add('https://a.test/cats', 'The Fish');
  h.add('https://b.test/', 'Other');
  assert.strictEqual(h.list('fish').length, 1);
  assert.strictEqual(h.list('B.TEST').length, 1);
  assert.strictEqual(h.list('  ').length, 2);
  assert.strictEqual(h.list('zzz').length, 0);
  assert.strictEqual(h.list(42).length, 2);
});

test('history: single-entry removal, clearing, 5000 cap', () => {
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
  h.add('https://new.test/', 'N');
  assert.strictEqual(h.list().length, 5000);
  assert.strictEqual(h.list()[0].url, 'https://new.test/');
  assert.strictEqual(h.list().at(-1).url, 'https://x.test/4998'); // the oldest (end of list) is dropped
});

test('history: corrupt file or invalid entries ignored', () => {
  const { h, file } = make();
  fs.writeFileSync(file, JSON.stringify([null, { id: 'a', title: 't', url: 'guppy://x', visitedAt: 1 }, { id: 'b', title: 't', url: 'https://ok.test/', visitedAt: 1 }, { title: 't', url: 'https://noid.test/', visitedAt: 1 }]));
  assert.deepStrictEqual(h.list().map((e) => e.id), ['b']);
  fs.writeFileSync(file, '{not json');
  assert.deepStrictEqual(h.list(), []);
});

test('history: an entry without a title is readable and filterable', () => {
  const { h, file } = make();
  fs.writeFileSync(file, JSON.stringify([{ id: 'a', url: 'https://a.test/', visitedAt: 1 }]));
  assert.strictEqual(h.list('a.test').length, 1);
  assert.strictEqual(h.list()[0].title, 'https://a.test/');
});
