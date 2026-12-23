// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { table } = require('../../tools/measure');

const root = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const measured = JSON.parse(read('docs/measurements.json'));
const mb = (bytes) => (bytes / 1048576).toFixed(1);
const pct = (from, to) => (((to - from) / from) * 100).toFixed(0);

test('the README quotes the measurement table of docs/measurements.json as it is', () => {
  assert.ok(read('README.md').includes(table(measured)));
});

test('the CHANGELOG 1.3.0 entry quotes the figures of docs/measurements.json', () => {
  const { electron: e, tauri: t, weights: w } = measured;
  const entry = read('CHANGELOG.md').split('## [1.3.0]')[1].split('\n## [')[0];
  for (const text of [
    `installer ${mb(w.tauri.installer)} MiB instead of ${mb(w.electron.installer)} MiB (${pct(w.electron.installer, w.tauri.installer)} %)`,
    `installed folder ${mb(w.tauri.installedFolder)} MiB instead of ${mb(w.electron.installedFolder)} MiB (${pct(w.electron.installedFolder, w.tauri.installedFolder)} %)`,
    `${mb(t.loaded.median)} MiB instead of ${mb(e.loaded.median)} MiB with every tab loaded (${pct(e.loaded.median, t.loaded.median)} %)`,
    `${mb(t.asleep.median)} MiB once the idle tabs are asleep (${pct(e.asleep.median, t.asleep.median)} %)`,
  ]) assert.ok(entry.includes(text), text);
});

test('the version is the same in every manifest', () => {
  const version = JSON.parse(read('package.json')).version;
  assert.strictEqual(JSON.parse(read('src-tauri/tauri.conf.json')).version, version);
  assert.match(read('src-tauri/Cargo.toml'), new RegExp(`^version = "${version.replace(/\./g, '\\.')}"$`, 'm'));
  const changelog = read('CHANGELOG.md');
  assert.strictEqual(changelog.match(/^## \[(\d[^\]]*)\]/m)[1], version);
  assert.ok(read('src-tauri/Cargo.lock').includes(`name = "guppy"\nversion = "${version}"`));
  assert.strictEqual(JSON.parse(read('package-lock.json')).version, version);
});

test('the deliverable README names no version number', () => {
  assert.ok(!/^Guppy \d/.test(read('deliverable/README.txt')));
});

test('the README version badge and relative links match the repository', () => {
  const readme = read('README.md');
  assert.ok(readme.includes(`badge/version-${JSON.parse(read('package.json')).version}-`));
  const targets = [...readme.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)|src="([^"]+)"/g)].map((m) => m[1] || m[2]);
  for (const target of targets.filter((t) => !/^https?:/.test(t))) assert.ok(fs.existsSync(path.join(root, target)), target);
});
