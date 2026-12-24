// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', '..', 'src-tauri', 'src', 'updater');
const MAX_LINES = 300;

test('no file of the updater module holds more than 300 lines outside its tests', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.rs'));
  assert.ok(files.length >= 4, 'the updater module is split into files');
  for (const file of files) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    const tests = lines.findIndex((l, i) => l === '#[cfg(test)]' && lines[i + 1] === 'mod tests {');
    const code = tests === -1 ? lines.length : tests;
    assert.ok(code <= MAX_LINES, `${file} has ${code} lines before its tests`);
  }
});
