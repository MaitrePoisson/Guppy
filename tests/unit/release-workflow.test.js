// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'release.yml'), 'utf8').replace(/\r\n/g, '\n');

test('the workflow runs on version tags and by hand, with the right to write releases', () => {
  assert.match(text, /^on:\n {2}push:\n {4}tags:\n {6}- 'v\*'$/m);
  assert.match(text, /^ {2}workflow_dispatch:\n {4}inputs:\n {6}tag:/m);
  assert.match(text, /^permissions:\n {2}contents: write$/m);
  assert.ok(!/^ {2}(issues|actions|packages|pull-requests): /m.test(text));
});

test('the release is published for the tag with the repository token, never as a draft', () => {
  assert.match(text, /GH_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(text, /gh release create "\$TAG" --verify-tag .*--latest/);
  assert.match(text, /gh release edit "\$TAG" --draft=false --prerelease=false --latest/);
  assert.ok(!/--draft(?!=false)|draft: true|--prerelease(?!=false)/.test(text));
  assert.ok(!/(ghp_|gho_|github_pat_)/.test(text));
});

test('CONTRIBUTING.md states the rule of a release at every milestone and the way to follow it', () => {
  const rules = fs.readFileSync(path.join(__dirname, '..', '..', 'CONTRIBUTING.md'), 'utf8');
  assert.match(rules, /^## A release at every milestone$/m);
  assert.match(rules, /every finished milestone is pushed as a release/);
  assert.match(rules, /npm run release:bump -- X\.Y\.Z/);
  assert.match(rules, /npm run release:publish/);
  assert.match(rules, /do not start the next milestone until the release exists/);
});

test('the tag is checked against package.json and the notes come from the CHANGELOG', () => {
  assert.match(text, /\[ "\$TAG" != "v\$version" \]/);
  assert.match(text, /require\('\.\/tools\/publish-release'\)/);
  assert.ok(!/\.ath(?:an)or|M\d{3}/.test(text));
});

test('the file is plain two-space YAML with English names and the notes say where the downloads are', () => {
  assert.ok(!/\t/.test(text));
  assert.deepStrictEqual(text.match(/^[a-z_]+:/gm), ['name:', 'on:', 'permissions:', 'jobs:']);
  assert.ok(text.match(/^ *(- )?name: .+$/gm).every((l) => /^[\x20-\x7e]+$/.test(l)));
  assert.match(text, /attached by the maintainer from a local build/);
  assert.match(text, /runs-on: ubuntu-latest/);
});

test('no release is published unless the unit tests pass first', () => {
  assert.match(text, /^ {2}tests:\n {4}name: .+\n {4}runs-on: windows-latest$/m);
  assert.match(text, /run: npm test$/m);
  assert.match(text, /^ {2}release:\n {4}name: .+\n {4}needs: tests$/m);
});
