// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
const CHECKS = ['check-no-comments', 'check-headers', 'check-theme', 'check-english', 'check-commits'];

test('ci.yml runs on every push and pull request with read-only permissions', () => {
  assert.match(ci, /^on:\n {2}push:\n {2}pull_request:\n/m);
  assert.match(ci, /^permissions:\n {2}contents: read\n/m);
  assert.match(ci, /cancel-in-progress: true/);
});

test('ci.yml runs the unit tests and each of the five checks by their real path', () => {
  assert.match(ci, /run: npm test$/m);
  for (const name of CHECKS) {
    assert.ok(fs.existsSync(path.join(root, 'tools', `${name}.js`)), `${name}.js is missing`);
    assert.match(ci, new RegExp(`run: node tools/${name}\\.js$`, 'm'), `${name}.js is not run`);
  }
});

test('ci.yml fetches the whole history for the commit check', () => {
  assert.match(ci, /fetch-depth: 0/);
  assert.match(ci, /pull_request\.head\.sha/);
});

test('the release workflow is still there', () => {
  assert.ok(fs.existsSync(path.join(root, '.github', 'workflows', 'release.yml')));
});
