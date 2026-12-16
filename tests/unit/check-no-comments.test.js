const test = require('node:test');
const assert = require('node:assert');
const { commentOffsets } = require('../../tools/check-no-comments');

const BS = String.fromCharCode(92);

test('JS: line and block comments are found, comment-like strings are not', () => {
  assert.strictEqual(commentOffsets('a.js', 'const a = 1;').length, 0);
  assert.strictEqual(commentOffsets('a.js', 'const u = "http://x"; const r = /[/]{2}/;').length, 0);
  assert.strictEqual(commentOffsets('a.js', 'const a = 1; // note').length, 1);
  assert.strictEqual(commentOffsets('a.js', '/* a */ const a = 1;').length, 1);
});

test('Rust: comments, doc comments and nested blocks are found; strings and lifetimes are not', () => {
  assert.strictEqual(commentOffsets('a.rs', 'fn f<' + "'a" + '>(x: &' + "'a" + ' str) -> &' + "'a" + ' str { x }').length, 0);
  assert.strictEqual(commentOffsets('a.rs', 'let s = "// pas un commentaire";').length, 0);
  assert.strictEqual(commentOffsets('a.rs', 'let s = "a' + BS + '" // b";').length, 0);
  assert.strictEqual(commentOffsets('a.rs', 'let s = r#"/* "# ; let c = ' + "'" + '"' + "'" + ';').length, 0);
  assert.strictEqual(commentOffsets('a.rs', 'let x = 1; // c').length, 1);
  assert.strictEqual(commentOffsets('a.rs', '/// doc' + String.fromCharCode(10) + 'fn f() {}').length, 1);
  assert.strictEqual(commentOffsets('a.rs', '/* a /* b */ c */ fn f() {}').length, 1);
});

test('CSS: block comments are found, strings are not', () => {
  assert.strictEqual(commentOffsets('a.css', 'a { content: "/* x */"; }').length, 0);
  assert.strictEqual(commentOffsets('a.css', 'a { color: red; } /* c */').length, 1);
});

test('HTML: markup, script and style comments are found', () => {
  assert.strictEqual(commentOffsets('a.html', '<p>ok</p><script>let a = 1;</script><style>a{}</style>').length, 0);
  assert.strictEqual(commentOffsets('a.html', '<p>x</p><!-- c -->').length, 1);
  assert.strictEqual(commentOffsets('a.html', '<script>let a = 1; // c</script>').length, 1);
  assert.strictEqual(commentOffsets('a.html', '<style>a{} /* c */</style>').length, 1);
  assert.strictEqual(commentOffsets('a.html', '<script type="application/json">{"a":"//"}</script>').length, 0);
});

test('JSON: valid JSON has no comments, a commented one is flagged', () => {
  assert.strictEqual(commentOffsets('a.json', '{"a": "// x"}').length, 0);
  assert.strictEqual(commentOffsets('a.json', '{"a": 1} // c').length, 1);
});
