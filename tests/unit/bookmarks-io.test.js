const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createBookmarks } = require('../../src/main/bookmarks');
const { parseNetscape, toNetscape, InvalidBookmarkFile, MAX_BYTES } = require('../../src/main/bookmarks-io');

const fixture = (name) => fs.readFileSync(path.join(__dirname, '..', 'fixtures', name));
const make = () => createBookmarks(new JsonStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bmio-')), 'bookmarks.json'), []));
// Shape without ids/dates: [title, url] for a bookmark, [title, [children]] for a folder.
const shape = (nodes) => nodes.map((n) => (n.type === 'folder' ? [n.title, shape(n.children)] : [n.title, n.url]));
const invalid = (input) => assert.throws(() => parseNetscape(input), (e) => e instanceof InvalidBookmarkFile && e.name === 'InvalidBookmarkFile');

test('netscape: Chrome-style fixture, bars are ordinary folders, entities decoded, javascript: dropped', () => {
  const { items, invalid: bad } = parseNetscape(fixture('bookmarks-netscape.html'));
  assert.strictEqual(bad, 1);
  assert.deepStrictEqual(shape(items), [
    ['Bookmarks bar', [['Alpha & Omega', 'https://alpha.test/'], ['News', [['Caf\u00e9 du jour \u2013 \u{1f41f}', 'https://news.test/?a=1&b=2']]]]],
    ['Other bookmarks', [['Plain', 'http://plain.test/path']]],
  ]);
  assert.strictEqual(items[0].children[0].addedAt, 1700000001000);
});

test('netscape: Firefox-style fixture, descriptions ignored, missing </DL> at the end tolerated', () => {
  const { items, invalid: bad } = parseNetscape(fixture('bookmarks-firefox.html'));
  assert.strictEqual(bad, 0);
  assert.deepStrictEqual(shape(items), [
    ['Mozilla Firefox', [['Help and Tips', 'https://help.test/'], ['About us', 'https://about.test/']]],
    ['Bookmarks Toolbar', [['Toolbar link', 'https://toolbar.test/']]],
  ]);
});

test('netscape: lower case, no <p>, no </DL>, extra </DL>, unquoted attributes, no </A>', () => {
  const html = '<!doctype netscape-bookmark-file-1><dl><dt><h3>F</h3><dl><dt><a href=https://a.test/ add_date=5>A<dt><a href="https://b.test/">B</a></dl></dl></dl></dl><dt><a href="https://c.test/">C</a>';
  const { items } = parseNetscape(html);
  assert.deepStrictEqual(shape(items), [['F', [['A', 'https://a.test/'], ['B', 'https://b.test/']]], ['C', 'https://c.test/']]);
  assert.strictEqual(items[0].children[0].addedAt, 5000);
});

test('netscape: entities (named, decimal, hex), no double decoding, unknown ones kept', () => {
  const { items } = parseNetscape('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://a.test/?x=1&amp;y=2">&lt;b&gt; &quot;q&quot; &#233;&#xE9; &amp;lt; &bogus; &#0; &#99999999;</A></DL>');
  assert.strictEqual(items[0].url, 'https://a.test/?x=1&y=2');
  assert.strictEqual(items[0].title, '<b> "q" \u00e9\u00e9 &lt; &bogus; &#0; &#99999999;');
});

test('netscape: title without text falls back to the URL, markup inside a title is dropped', () => {
  const { items } = parseNetscape('<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT><A HREF="https://a.test/"></A><DT><A HREF="https://b.test/"><b>Bold</b> <i>title</i></A></DL>');
  assert.deepStrictEqual(shape(items), [['https://a.test/', 'https://a.test/'], ['Bold title', 'https://b.test/']]);
});

test('netscape: hostile input (script, javascript:, data:, file:, event handlers) never yields a bookmark', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><script>var x = '<DT><A HREF="https://evil.test/">x</A>';</script>
    <DT><A HREF="javascript:alert(1)">js</A><DT><A HREF="JaVaScRiPt:alert(1)">js2</A><DT><A HREF="data:text/html,<script>1</script>">d</A>
    <DT><A HREF="file:///c:/secret">f</A><DT><A HREF="ftp://a.test/">ftp</A><DT><A>nohref</A>
    <DT><A HREF="https://ok.test/" onclick="alert(1)">&lt;script&gt;alert(1)&lt;/script&gt;</A></DL>`;
  const { items, invalid: bad } = parseNetscape(html);
  assert.strictEqual(bad, 6);
  assert.deepStrictEqual(shape(items), [['<script>alert(1)</script>', 'https://ok.test/']]);
});

test('netscape: folders deeper than the store allows are flattened into their ancestor, nothing lost', () => {
  const open = (n) => Array.from({ length: n }, (_, i) => `<DT><H3>L${i + 1}</H3><DL>`).join('');
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL>${open(7)}<DT><A HREF="https://deep.test/">Deep</A>${'</DL>'.repeat(8)}`;
  const bm = make();
  const res = bm.importTree(parseNetscape(html).items);
  assert.deepStrictEqual([res.added, res.skipped], [1, 0]);
  const node = bm.list()[0];
  let depth = 1;
  for (let p = bm.tree(); p[0].children; p = p[0].children) depth++;
  assert.strictEqual(node.url, 'https://deep.test/');
  assert.ok(depth <= 5);
});

test('netscape: rejects JSON, binary, empty, plain web page, unfitting types and files over 5 MB', () => {
  invalid('');
  invalid('   \n');
  invalid('{"roots":{"bookmark_bar":{"children":[]}}}');
  invalid(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]));
  invalid(fixture('bookmarks-invalid.html'));
  invalid(null);
  invalid(42);
  invalid(Buffer.concat([fixture('bookmarks-netscape.html'), Buffer.alloc(MAX_BYTES)]));
  invalid(`<!DOCTYPE NETSCAPE-Bookmark-file-1>${' '.repeat(MAX_BYTES)}`);
});

test('netscape: an empty but valid file gives no items, a BOM is accepted', () => {
  assert.deepStrictEqual(parseNetscape('\uFEFF<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p></DL><p>'), { items: [], invalid: 0 });
});

test('netscape: a pathological file is parsed in linear time', () => {
  const t = Date.now();
  parseNetscape(`<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><DT>${'<a '.repeat(1_000_000)}${"<a '".repeat(100_000)}`);
  assert.ok(Date.now() - t < 5000);
});

test('netscape: toNetscape writes a valid, escaped file', () => {
  const bm = make();
  bm.toggle('https://a.test/?x=1&y="2"', '<b>Tom & "Jerry"</b>');
  const folder = bm.addFolder("Dad's <stuff>");
  const html = toNetscape(bm.tree());
  assert.match(html, /^<!DOCTYPE NETSCAPE-Bookmark-file-1>\n/);
  assert.match(html, /charset=UTF-8/);
  assert.match(html, /<DL><p>/);
  assert.match(html, /<DT><A HREF="https:\/\/a\.test\/\?x=1&amp;y=&quot;2&quot;" ADD_DATE="\d+">&lt;b&gt;Tom &amp; &quot;Jerry&quot;&lt;\/b&gt;<\/A>/);
  assert.match(html, /<DT><H3 ADD_DATE="\d+">Dad&#39;s &lt;stuff&gt;<\/H3>/);
  assert.ok(folder && !html.includes('<b>Tom'));
});

test('netscape: export then import gives the same tree (titles, urls, order, dates in seconds)', () => {
  const a = make();
  a.toggle('https://root.test/', 'Root & co');
  const f = a.addFolder('Caf\u00e9 \u{1f41f}');
  const g = a.addFolder('Sub', f.id);
  a.addFolder('Empty');
  a.importTree([{ type: 'bookmark', title: 'In f', url: 'https://f.test/', addedAt: 1700000123456, parentId: null }]);
  a.move(a.list().find((b) => b.url === 'https://f.test/').id, g.id, 0);
  const b = make();
  const { items, invalid: bad } = parseNetscape(Buffer.from(toNetscape(a.tree()), 'utf8'));
  assert.strictEqual(bad, 0);
  assert.strictEqual(b.importTree(items).added, 2);
  const strip = (nodes) => nodes.map((n) => ({ type: n.type, title: n.title, url: n.url, addedAt: Math.floor(n.addedAt / 1000), children: n.children && strip(n.children) }));
  assert.deepStrictEqual(strip(b.tree()), strip(a.tree()));
});

test('importTree: merges folders by (parent, title) and skips URLs already in the same folder', () => {
  const bm = make();
  const f = bm.addFolder('Work');
  const first = bm.importTree([{ type: 'folder', title: 'Work', children: [{ type: 'bookmark', title: 'X', url: 'https://x.test/' }, { type: 'folder', title: 'New', children: [{ type: 'bookmark', title: 'Y', url: 'https://y.test/' }] }] }]);
  assert.deepStrictEqual(first, { added: 2, duplicates: 0, skipped: 0 });
  assert.strictEqual(bm.tree().length, 1);
  assert.strictEqual(bm.tree()[0].id, f.id);
  const again = bm.importTree([{ type: 'folder', title: 'Work', children: [{ type: 'bookmark', title: 'X2', url: 'https://x.test/' }, { type: 'folder', title: 'New', children: [{ type: 'bookmark', title: 'Y', url: 'https://y.test/' }] }] }, { type: 'bookmark', title: 'X at root', url: 'https://x.test/' }]);
  assert.deepStrictEqual(again, { added: 1, duplicates: 2, skipped: 0 });
  assert.deepStrictEqual(shape(bm.tree()), [['Work', [['X', 'https://x.test/'], ['New', [['Y', 'https://y.test/']]]]], ['X at root', 'https://x.test/']]);
});

test('importTree: the same URL twice in one import counts one duplicate; same URL in two folders is fine', () => {
  const bm = make();
  const r = bm.importTree([{ type: 'bookmark', title: 'A', url: 'https://a.test/' }, { type: 'bookmark', title: 'A', url: 'https://a.test/' }, { type: 'folder', title: 'F', children: [{ type: 'bookmark', title: 'A', url: 'https://a.test/' }] }]);
  assert.deepStrictEqual(r, { added: 2, duplicates: 1, skipped: 0 });
});

test('importTree: refuses unsafe URLs and untitled folders, changes nothing and does not notify when nothing is new', () => {
  const bm = make();
  let calls = 0;
  bm.onChange(() => calls++);
  const r = bm.importTree([{ type: 'bookmark', title: 'js', url: 'javascript:alert(1)' }, { type: 'folder', title: '  ', children: [] }, null, { type: 'bookmark', title: 'no url' }]);
  assert.deepStrictEqual(r, { added: 0, duplicates: 0, skipped: 4 });
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(bm.importTree('nope'), { added: 0, duplicates: 0, skipped: 0 });
  bm.importTree([{ type: 'bookmark', title: 'A', url: 'https://a.test/' }]);
  assert.strictEqual(calls, 1);
  assert.deepStrictEqual(bm.importTree([{ type: 'bookmark', title: 'A', url: 'https://a.test/' }]), { added: 0, duplicates: 1, skipped: 0 });
  assert.strictEqual(calls, 1);
});

test('importTree: an empty folder is created (one change event), the import respects the 5000 items limit', () => {
  const bm = make();
  bm.importTree([{ type: 'folder', title: 'Empty', children: [] }]);
  assert.deepStrictEqual(shape(bm.tree()), [['Empty', []]]);
  const many = Array.from({ length: 5100 }, (_, i) => ({ type: 'bookmark', title: `n${i}`, url: `https://a.test/${i}` }));
  const r = bm.importTree(many);
  assert.deepStrictEqual(r, { added: 4999, duplicates: 0, skipped: 101 });
  assert.strictEqual(bm.list().length, 4999);
});

test('importTree: imported fixture then import again = all duplicates', () => {
  const bm = make();
  const { items } = parseNetscape(fixture('bookmarks-netscape.html'));
  assert.deepStrictEqual(bm.importTree(items), { added: 3, duplicates: 0, skipped: 0 });
  assert.deepStrictEqual(bm.importTree(items), { added: 0, duplicates: 3, skipped: 0 });
});
