// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SELF = 'tests/unit/legacy-leftovers.test.js';
const KEPT = [
  { item: 'build/icon.png', owner: 'build/', users: /'\.\.', 'build'/ },
  { item: 'tools/build-electron-baseline.js', owner: 'tools/build-electron-baseline.js', users: /require\('\.\/build-electron-baseline'\)|build-electron-baseline\.js/ }
];

function trackedText() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString('utf8');
  return out.split('\0').filter((f) => f && fs.existsSync(path.join(ROOT, f)));
}

for (const { item, owner, users } of KEPT) {
  test(`${owner} still has a user: if this fails, archive or remove it and its section in docs/MIGRATION.md`, () => {
    assert.ok(fs.existsSync(path.join(ROOT, item)), `${item} is missing`);
    const hits = trackedText().filter((f) => f !== SELF && f !== item && !f.startsWith('docs/') && !/\.(png|ico|exe|lock)$/.test(f) && users.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    assert.ok(hits.length > 0, `${owner} is used by nothing any more`);
  });
}

test('the kept leftovers are documented in docs/MIGRATION.md', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'MIGRATION.md'), 'utf8');
  assert.match(doc, /## Electron leftovers: what is kept and why/);
  for (const { owner } of KEPT) assert.ok(doc.includes(`\`${owner}\``), `${owner} is not explained`);
});
