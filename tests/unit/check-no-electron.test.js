// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { offenders } = require('../../tools/check-no-electron');

const script = path.join(__dirname, '..', '..', 'tools', 'check-no-electron.js');

function repo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-noelectron-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

test('a file outside the allow list that names Electron is reported', () => {
  const dir = repo({ 'src/app.js': 'const x = "Electron";\n', 'CHANGELOG.md': 'was Electron\n', 'src/ok.js': 'fine\n' });
  assert.deepStrictEqual(offenders(dir, ['src/app.js', 'CHANGELOG.md', 'src/ok.js']), ['src/app.js']);
});

test('the command fails on a stray mention and passes without it', () => {
  const bad = repo({ 'src/app.js': 'electron\n', 'CHANGELOG.md': 'electron\n' });
  const failed = spawnSync(process.execPath, [script, bad], { encoding: 'utf8' });
  assert.strictEqual(failed.status, 1);
  assert.match(failed.stderr, /src\/app\.js/);
  const good = repo({ 'src/app.js': 'nothing\n', 'CHANGELOG.md': 'electron\n' });
  assert.strictEqual(spawnSync(process.execPath, [script, good]).status, 0);
});
