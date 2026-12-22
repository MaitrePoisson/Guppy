// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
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

test('JS: a shebang is not a comment, URLs, regexes and templates hide none', () => {
  assert.strictEqual(commentOffsets('a.js', '#!/usr/bin/env node' + String.fromCharCode(10) + 'run();').length, 0);
  assert.strictEqual(commentOffsets('a.js', 'const u = `http://x/${a}// y /* z */`;').length, 0);
  assert.strictEqual(commentOffsets('a.js', 'const r = /\\/\\/[/*]/; const u = ' + "'//x'" + ';').length, 0);
});

const { strip, verify } = require('../../tools/strip-comments');

test('strip: removes only comments, keeps strings, regexes, templates, URLs and the shebang', () => {
  const nl = String.fromCharCode(10);
  const source = ['#!/usr/bin/env node', '// header', 'const u = "http://x"; // tail', 'const r = /\\/\\//g;', 'const t = `a // b ${u /* in */}`;', '/* block', ' * more */', 'return_(1 /* mid */ + 2);', ''].join(nl);
  const result = strip('a.js', source);
  assert.strictEqual(result, ['#!/usr/bin/env node', 'const u = "http://x";', 'const r = /\\/\\//g;', 'const t = `a // b ${u }`;', 'return_(1 + 2);', ''].join(nl));
  verify('a.js', source, result);
  assert.strictEqual(commentOffsets('a.js', result).length, 0);
});

test('strip: glued tokens stay apart and a comment in an HTML script goes', () => {
  assert.strictEqual(strip('a.js', 'return/**/1;'), 'return 1;');
  const html = '<!-- c --><script>let a = 1; // c' + String.fromCharCode(10) + '</script><style>a{} /* c */</style>';
  const result = strip('a.html', html);
  assert.strictEqual(commentOffsets('a.html', result).length, 0);
  assert.ok(result.includes('let a = 1;') && result.includes('a{}'));
});
