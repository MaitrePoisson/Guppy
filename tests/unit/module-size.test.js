// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', 'src-tauri', 'src');
const MAX_BYTES = 20 * 1024;

for (const name of ['tabs', 'webview2']) {
  test(`no file of the ${name} module reaches 20 KB`, () => {
    const dir = path.join(root, name);
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.rs'));
    assert.ok(files.length >= 10, `the ${name} module is split into files`);
    assert.ok(!fs.existsSync(`${dir}.rs`), `${name}.rs does not come back next to ${name}/`);
    for (const file of files) {
      const size = fs.statSync(path.join(dir, file)).size;
      assert.ok(size < MAX_BYTES, `${name}/${file} has ${size} bytes`);
    }
  });
}
