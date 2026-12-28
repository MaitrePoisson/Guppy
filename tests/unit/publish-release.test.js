// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { changelogNotes, releaseBody, plan, ASSETS } = require('../../tools/publish-release');

const CHANGELOG = ['# Changelog', '', '## [Unreleased]', '', '## [1.5.0] - 2026-12-23', '', 'Intro.', '', '### Added', '- Private browsing', '', '## [1.4.0] - 2026-12-23', '', '- Zoom', '', '## [0.9.0]', '- Oldest'].join('\n');

test('the notes are the CHANGELOG section of the version', () => {
  assert.strictEqual(changelogNotes(CHANGELOG, '1.5.0'), 'Intro.\n\n### Added\n- Private browsing');
  assert.strictEqual(changelogNotes(CHANGELOG, '0.9.0'), '- Oldest');
  assert.strictEqual(changelogNotes(CHANGELOG, '1.5.1'), null);
  assert.strictEqual(changelogNotes(CHANGELOG, '1.50'), null);
  assert.strictEqual(changelogNotes(CHANGELOG.replace('Intro.', '').replace('### Added\n- Private browsing', ''), '1.5.0'), null);
});

test('the release body is English then French, with the SHA-256 of the files at the very bottom', () => {
  const body = releaseBody({ version: '1.5.0', notes: 'N', notesFr: 'F', sums: [['GuppySetup.exe', 'ab'], ['Guppy-win-x64.zip', 'cd']] });
  assert.match(body, /^# Guppy 1\.5\.0/);
  assert.ok(body.indexOf('## English\n\nN') < body.indexOf('## Français\n\nF') && body.indexOf('## Français') < body.indexOf('## SHA-256')); // check-english: allow
  assert.ok(body.trimEnd().endsWith('```') && body.trimEnd().split('\n').slice(-3, -1).join('|') === 'GuppySetup.exe  ab|Guppy-win-x64.zip  cd');
});

test('every version in CHANGELOG.fr.md mirrors CHANGELOG.md and the current version has French notes', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
  const version = JSON.parse(read('package.json')).version;
  assert.ok(changelogNotes(read('CHANGELOG.fr.md'), version), 'CHANGELOG.fr.md has no section for ' + version);
  const bullets = (text) => (text.match(/^- /gm) || []).length;
  assert.strictEqual(bullets(changelogNotes(read('CHANGELOG.fr.md'), version)), bullets(changelogNotes(read('CHANGELOG.md'), version)));
});

test('a missing release is created as a published latest release with its tag pushed first', () => {
  const steps = plan({ version: '1.5.0', tag: 'v1.5.0', tagExists: false, releaseExists: false, assets: ['deliverable/GuppySetup.exe'], body: 'B' });
  assert.deepStrictEqual(steps.map((s) => s.args.slice(0, 2).join(' ')), ['tag -a', 'push origin', 'release create']);
  const create = steps[2].args;
  assert.ok(create.includes('--latest') && create.includes('deliverable/GuppySetup.exe'));
  assert.ok(!create.includes('--draft') && !create.includes('--prerelease'));
  assert.strictEqual(steps[2].input, 'B');
});

test('an existing tag is never recreated and an existing release is edited and uploaded again', () => {
  const steps = plan({ version: '1.5.0', tag: 'v1.5.0', tagExists: true, releaseExists: true, assets: ['deliverable/latest.json'], body: 'B' });
  assert.deepStrictEqual(steps.map((s) => s.args.slice(0, 2).join(' ')), ['push origin', 'release edit', 'release upload']);
  assert.ok(steps[1].args.includes('--draft=false') && steps[2].args.includes('--clobber'));
});

test('the dry run executes nothing, and a tag that is not the package version is refused', () => {
  const script = path.join(__dirname, '..', '..', 'tools', 'publish-release.js');
  const dry = spawnSync(process.execPath, [script, '--dry-run'], { encoding: 'utf8' });
  assert.strictEqual(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /would run: git push origin v\d/);
  assert.match(dry.stdout, /would run: gh release (create|edit) v\d/);
  const bad = spawnSync(process.execPath, [script, 'v0.0.1', '--dry-run'], { encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /does not match package\.json version/);
});

test('the names of the published files never change', () => {
  assert.deepStrictEqual(ASSETS, ['GuppySetup.exe', 'Guppy-win-x64.zip', 'latest.json', 'latest.yml', 'GuppySetup.exe.sig']);
  const deliverable = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'make-deliverable.js'), 'utf8');
  for (const name of ['GuppySetup.exe', 'Guppy-win-x64.zip']) assert.ok(deliverable.includes(name), name);
  const feed = fs.readFileSync(path.join(__dirname, '..', '..', 'tools', 'make-update-feed.js'), 'utf8');
  for (const name of ['latest.json', 'latest.yml']) assert.ok(feed.includes(name), name);
});
