// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const DOWNLOADS = path.join(root, 'deliverable');
const ASSETS = ['GuppySetup.exe', 'Guppy-win-x64.zip', 'latest.json', 'latest.yml', 'GuppySetup.exe.sig'];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function changelogNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const head = new RegExp(`^## \\[${escapeRe(version)}\\]`);
  const start = lines.findIndex((l) => head.test(l));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^## /.test(l));
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  return body || null;
}

function releaseBody({ version, notes, notesFr, sums }) {
  const head = [`# Guppy ${version}`, '', 'Download `GuppySetup.exe` (installer) or `Guppy-win-x64.zip` (no installation, needs the Microsoft Edge WebView2 Runtime) below. The builds are not Authenticode-signed: Windows SmartScreen may show a warning.', '', 'Téléchargez `GuppySetup.exe` (installeur) ou `Guppy-win-x64.zip` (sans installation, nécessite le runtime Microsoft Edge WebView2) ci-dessous. Les versions ne sont pas signées Authenticode : Windows SmartScreen peut afficher un avertissement.', '']; // check-english: allow
  const hashes = sums.length ? ['', '## SHA-256', '', '```', ...sums.map(([name, sum]) => `${name}  ${sum}`), '```'] : [];
  return [...head, '## English', '', notes, '', '## Français', '', notesFr, ...hashes, ''].join('\n'); // check-english: allow
}

function plan({ version, tag, tagExists, releaseExists, assets, body }) {
  const title = `Guppy ${version}`;
  const steps = [];
  if (!tagExists) steps.push({ cmd: 'git', args: ['tag', '-a', tag, '-m', title] });
  steps.push({ cmd: 'git', args: ['push', 'origin', tag] });
  if (releaseExists) {
    steps.push({ cmd: 'gh', args: ['release', 'edit', tag, '--title', title, '--notes-file', '-', '--draft=false', '--prerelease=false', '--latest'], input: body });
    if (assets.length) steps.push({ cmd: 'gh', args: ['release', 'upload', tag, ...assets, '--clobber'] });
  } else {
    steps.push({ cmd: 'gh', args: ['release', 'create', tag, ...assets, '--title', title, '--notes-file', '-', '--verify-tag', '--latest'], input: body, fallbackToEdit: true });
  }
  return steps;
}

function run({ cmd, args, input }) {
  return spawnSync(cmd, args, { cwd: root, input, encoding: 'utf8', stdio: ['pipe', 'inherit', 'inherit'] }).status === 0;
}

function probe(cmd, args) {
  return spawnSync(cmd, args, { cwd: root, stdio: 'ignore' }).status === 0;
}

function publish({ tag, dryRun = false, dir = DOWNLOADS, log = console.log } = {}) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  tag = tag || `v${version}`;
  if (tag !== `v${version}`) throw new Error(`tag ${tag} does not match package.json version ${version} (expected v${version})`);
  const notes = changelogNotes(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), version);
  if (!notes) throw new Error(`CHANGELOG.md has no section "## [${version}]" with content`);
  const notesFr = changelogNotes(fs.readFileSync(path.join(root, 'CHANGELOG.fr.md'), 'utf8'), version);
  if (!notesFr) throw new Error(`CHANGELOG.fr.md has no section "## [${version}]" with content`);
  const present = ASSETS.filter((a) => fs.existsSync(path.join(dir, a)));
  const sums = present.filter((a) => /\.(exe|zip)$/.test(a)).map((a) => [a, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, a))).digest('hex')]);
  const assets = present.map((a) => path.relative(root, path.join(dir, a)));
  const steps = plan({ version, tag, tagExists: probe('git', ['rev-parse', '-q', '--verify', `refs/tags/${tag}`]), releaseExists: probe('gh', ['release', 'view', tag]), assets, body: releaseBody({ version, notes, notesFr, sums }) });
  for (const step of steps) {
    log(`${dryRun ? 'would run' : 'run'}: ${step.cmd} ${step.args.join(' ')}`);
    if (dryRun || run(step)) continue;
    if (step.fallbackToEdit && probe('gh', ['release', 'view', tag])) {
      const [edit, ...upload] = plan({ version, tag, tagExists: true, releaseExists: true, assets, body: step.input }).slice(1);
      if (run(edit) && (!upload.length || run(upload[0]))) continue;
    }
    throw new Error(`${step.cmd} ${step.args[0]} failed`);
  }
  return steps;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  try {
    publish({ tag: argv.find((a) => /^v\d/.test(a)), dryRun: argv.includes('--dry-run') });
  } catch (error) {
    console.error(`publish-release: ${error.message}`);
    process.exit(1);
  }
}

module.exports = { changelogNotes, releaseBody, plan, publish, ASSETS };
