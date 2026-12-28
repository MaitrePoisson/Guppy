// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const { bump, moveUnreleased, isNewer } = require('../../tools/bump-version');

const files = () => ({
  pkg: '{\n  "name": "guppy",\n  "version": "1.5.0"\n}\n',
  lock: '{\n  "version": "1.5.0",\n  "packages": {\n    "": {\n      "version": "1.5.0"\n    },\n    "node_modules/x": {\n      "version": "1.5.0"\n    }\n  }\n}\n',
  conf: '{\n  "version": "1.5.0",\n  "plugins": { "x": { "version": "1.5.0" } }\n}\n',
  cargo: '[package]\nname = "guppy"\nversion = "1.5.0"\n\n[dependencies]\nx = { version = "1.5.0" }\n',
  cargoLock: '[[package]]\nname = "other"\nversion = "1.5.0"\n\n[[package]]\nname = "guppy"\nversion = "1.5.0"\n',
  readme: '<img alt="Version 1.5.0" src="https://img.shields.io/badge/version-1.5.0-2ea44f">\n',
  changelog: '# Changelog\n\n## [Unreleased]\n\n### Added\n- A thing\n\n## [1.5.0] - 2026-12-23\n\n- Old\n',
});

test('every version file moves to the new version and nothing else changes', () => {
  const out = bump(files(), '1.6.0', '2026-12-24');
  assert.match(out.pkg, /"version": "1\.6\.0"/);
  assert.strictEqual(out.lock.match(/1\.6\.0/g).length, 2);
  assert.strictEqual(out.lock.match(/1\.5\.0/g).length, 1);
  assert.match(out.conf, /"version": "1\.6\.0",\n {2}"plugins": \{ "x": \{ "version": "1\.5\.0"/);
  assert.match(out.cargo, /^version = "1\.6\.0"$/m);
  assert.match(out.cargo, /x = \{ version = "1\.5\.0" \}/);
  assert.match(out.cargoLock, /name = "other"\nversion = "1\.5\.0"/);
  assert.match(out.readme, /alt="Version 1\.6\.0".*badge\/version-1\.6\.0-/);
  assert.match(out.cargoLock, /name = "guppy"\nversion = "1\.6\.0"/);
});

test('the Unreleased notes move under the new version and Unreleased is left empty', () => {
  const out = moveUnreleased(files().changelog, '1.6.0', '2026-12-24');
  assert.strictEqual(out, '# Changelog\n\n## [Unreleased]\n\n## [1.6.0] - 2026-12-24\n\n### Added\n- A thing\n\n## [1.5.0] - 2026-12-23\n\n- Old\n');
});

test('an old, equal or malformed version, an empty Unreleased and a missing version are refused', () => {
  assert.throws(() => bump(files(), '1.5.0', 'd'), /not newer/);
  assert.throws(() => bump(files(), '1.4.9', 'd'), /not newer/);
  assert.throws(() => bump(files(), '1.6', 'd'), /not a version/);
  assert.throws(() => moveUnreleased('## [Unreleased]\n\n## [1.5.0] - x\n- a\n', '1.6.0', 'd'), /empty/);
  assert.throws(() => bump({ ...files(), cargo: '[package]\nversion = "0.1.0"\n' }, '1.6.0', 'd'), /Cargo\.toml does not hold/);
  assert.ok(isNewer('1.10.0', '1.9.9') && isNewer('2.0.0', '1.99.99') && !isNewer('1.0.0', '1.0.0'));
});

test('the French changelog is bumped with the English one', () => {
  const out = bump({ ...files(), changelogFr: '# Journal\n\n## [Unreleased]\n\n### Ajouté\n- Une chose\n\n## [1.5.0] - 2026-12-23\n\n- Ancien\n' }, '1.6.0', '2026-12-24'); // check-english: allow
  assert.match(out.changelogFr, /## \[Unreleased\]\n\n## \[1\.6\.0\] - 2026-12-24\n\n### Ajouté\n- Une chose\n/); // check-english: allow
});
