// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { apply } = require('../../tools/add-headers');
const { addHeader, LINES } = require('../../tools/header');
const { commentOffsets } = require('../../tools/check-no-comments');
const { strip } = require('../../tools/strip-comments');

const FILES = {
  'a.js': 'const a = 1;\n',
  'b.js': '#!/usr/bin/env node\r\nconst b = 2;\r\n',
  'c.html': '<!doctype html>\n<p>x</p>\n',
  'd.css': 'a { color: red; }\n',
  'e.rs': '\uFEFFfn main() {}\n',
  'f.toml': 'name = "x"\n',
  'g.nsh': '!define A 1',
  'h.json': '{"a": 1}\n'
};

function temporaryFolder() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'headers-'));
  for (const [name, content] of Object.entries(FILES)) fs.writeFileSync(path.join(dir, name), content);
  return dir;
}

test('the header is added once, whatever the language, shebang, doctype, BOM or line endings', () => {
  const dir = temporaryFolder();
  const files = Object.keys(FILES);
  assert.deepStrictEqual(apply(dir, files, true).length, 7);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'a.js'), 'utf8'), FILES['a.js']);
  assert.strictEqual(apply(dir, files, false).length, 7);
  assert.strictEqual(apply(dir, files, false).length, 0);
  const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
  assert.strictEqual(read('a.js'), `// ${LINES[0]}\n// ${LINES[1]}\nconst a = 1;\n`);
  assert.strictEqual(read('b.js'), `#!/usr/bin/env node\r\n// ${LINES[0]}\r\n// ${LINES[1]}\r\nconst b = 2;\r\n`);
  assert.strictEqual(read('c.html'), `<!doctype html>\n<!-- ${LINES[0]} -->\n<!-- ${LINES[1]} -->\n<p>x</p>\n`);
  assert.strictEqual(read('d.css'), `/* ${LINES[0]} */\n/* ${LINES[1]} */\na { color: red; }\n`);
  assert.ok(read('e.rs').startsWith(`\uFEFF// ${LINES[0]}\n`));
  assert.strictEqual(read('f.toml'), `# ${LINES[0]}\n# ${LINES[1]}\nname = "x"\n`);
  assert.strictEqual(read('g.nsh'), `; ${LINES[0]}\n; ${LINES[1]}\n!define A 1`);
  assert.strictEqual(read('h.json'), FILES['h.json']);
});

test('the exact header is accepted at the top and is never stripped, any other comment is refused', () => {
  for (const name of ['a.js', 'c.html', 'd.css', 'f.toml']) {
    const withHeader = addHeader(name, FILES[name]);
    assert.strictEqual(commentOffsets(name, withHeader).length, 0, name);
    assert.strictEqual(strip(name, withHeader), withHeader, name);
  }
  const stray = addHeader('a.js', FILES['a.js']) + '// note\n';
  assert.strictEqual(commentOffsets('a.js', stray).length, 1);
  assert.strictEqual(commentOffsets('a.js', FILES['a.js'].replace('const', '// ' + LINES[0] + '\nconst')).length, 1);
  assert.strictEqual(commentOffsets('a.js', `// ${LINES[0]}\n// other\nconst a = 1;\n`).length, 2);
  assert.strictEqual(commentOffsets('a.js', 'const a = 1;\n' + addHeader('a.js', '')).length, 2);
});
