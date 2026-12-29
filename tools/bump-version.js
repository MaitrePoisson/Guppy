// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const FILES = {
  pkg: 'package.json',
  lock: 'package-lock.json',
  conf: 'src-tauri/tauri.conf.json',
  cargo: 'src-tauri/Cargo.toml',
  cargoLock: 'src-tauri/Cargo.lock',
  readme: 'README.md',
  changelog: 'CHANGELOG.md',
  changelogFr: 'CHANGELOG.fr.md',
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parts = (v) => v.split('.').map(Number);

function isNewer(next, current) {
  const [a, b] = [parts(next), parts(current)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function replaceFirst(text, re, replacement, count = 1) {
  let left = count;
  return text.replace(new RegExp(re.source, re.flags + 'g'), (m, ...groups) => (left-- > 0 ? replacement(m, ...groups) : m));
}

function moveUnreleased(changelog, version, date) {
  const lines = changelog.split('\n');
  const start = lines.findIndex((l) => /^## \[Unreleased\]\s*$/.test(l));
  if (start === -1) throw new Error('CHANGELOG.md has no "## [Unreleased]" section');
  const after = lines.slice(start + 1);
  const end = after.findIndex((l) => /^## /.test(l));
  const body = (end === -1 ? after : after.slice(0, end)).join('\n').trim();
  if (!body) throw new Error('the Unreleased section of CHANGELOG.md is empty: nothing to release');
  const rest = end === -1 ? [] : after.slice(end);
  return [...lines.slice(0, start + 1), '', `## [${version}] - ${date}`, '', body, '', ...rest].join('\n');
}

function bump(files, version, date) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" is not a version X.Y.Z`);
  const current = JSON.parse(files.pkg).version;
  if (!isNewer(version, current)) throw new Error(`${version} is not newer than the current version ${current}`);
  const cur = escapeRe(current);
  const field = new RegExp(`("version": ")${cur}(")`);
  const out = { ...files };
  out.pkg = replaceFirst(files.pkg, field, (m, a, b) => a + version + b);
  out.lock = replaceFirst(files.lock, field, (m, a, b) => a + version + b, 2);
  out.conf = replaceFirst(files.conf, field, (m, a, b) => a + version + b);
  out.cargo = replaceFirst(files.cargo, new RegExp(`^(version = ")${cur}(")`, 'm'), (m, a, b) => a + version + b);
  out.cargoLock = replaceFirst(files.cargoLock, new RegExp(`(name = "guppy"\\r?\\nversion = ")${cur}(")`), (m, a, b) => a + version + b);
  out.readme = files.readme.replace(`alt="Version ${current}"`, `alt="Version ${version}"`).replace(`badge/version-${current}-`, `badge/version-${version}-`);
  out.changelog = moveUnreleased(files.changelog, version, date);
  if (files.changelogFr !== undefined) out.changelogFr = moveUnreleased(files.changelogFr, version, date);
  for (const key of ['pkg', 'lock', 'conf', 'cargo', 'cargoLock', 'readme']) {
    if (out[key] === files[key]) throw new Error(`${FILES[key]} does not hold version ${current}`);
  }
  return out;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const version = argv.find((a) => /^\d/.test(a));
  try {
    if (!version) throw new Error('usage: node tools/bump-version.js X.Y.Z [--dry-run]');
    const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
    const files = Object.fromEntries(Object.entries(FILES).map(([key, name]) => [key, read(name)]));
    const out = bump(files, version, new Date().toISOString().slice(0, 10));
    for (const [key, name] of Object.entries(FILES)) {
      console.log(`${argv.includes('--dry-run') ? 'would update' : 'update'}: ${name}`);
      if (!argv.includes('--dry-run')) fs.writeFileSync(path.join(root, name), out[key]);
    }
  } catch (error) {
    console.error(`bump-version: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { bump, moveUnreleased, isNewer };
