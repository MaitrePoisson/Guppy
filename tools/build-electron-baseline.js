// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const tag = 'v1.2.0';
const toolsDir = process.env.TOOLS || path.join(os.homedir(), '.guppy-tools');
const baseDir = path.join(toolsDir, 'guppy-baseline');
const outDir = path.join(baseDir, tag.slice(1));
const workDir = path.join(baseDir, 'work');
const ARTIFACTS = ['GuppySetup.exe', 'latest.yml', 'win-unpacked'];

function run(command, args, cwd, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, CSC_LINK: '', CSC_KEY_PASSWORD: '', CSC_IDENTITY_AUTO_DISCOVERY: 'false', ...extraEnv }
  });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed (${result.status})`);
}

function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
  } catch {
    return null;
  }
}

function isCurrent(commit) {
  const manifest = readManifest();
  if (!manifest || manifest.commit !== commit) return false;
  if (!ARTIFACTS.every((name) => fs.existsSync(path.join(outDir, name)))) return false;
  return sha256(path.join(outDir, 'GuppySetup.exe')) === manifest.sha256;
}

function removeWorktree() {
  spawnSync('git', ['worktree', 'remove', '--force', workDir], { cwd: root });
  fs.rmSync(workDir, { recursive: true, force: true });
  spawnSync('git', ['worktree', 'prune'], { cwd: root });
}

function build(commit) {
  removeWorktree();
  fs.mkdirSync(baseDir, { recursive: true });
  try {
    git(['worktree', 'add', '--detach', workDir, commit]);
    run('npm', ['ci', '--no-audit', '--no-fund'], workDir);
    run('npx', ['electron-builder', '--win', 'nsis'], workDir);
    const dist = path.join(workDir, 'dist');
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    for (const name of ARTIFACTS) fs.cpSync(path.join(dist, name), path.join(outDir, name), { recursive: true });
    const version = JSON.parse(fs.readFileSync(path.join(workDir, 'package.json'), 'utf8')).version;
    const manifest = {
      version,
      tag,
      commit,
      sha256: sha256(path.join(outDir, 'GuppySetup.exe')),
      built: new Date().toISOString()
    };
    fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return manifest;
  } finally {
    removeWorktree();
  }
}

function fromDist(commit) {
  const dist = path.join(root, 'dist');
  if (!ARTIFACTS.every((name) => fs.existsSync(path.join(dist, name)))) throw new Error('no dist/ to fall back on');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of ARTIFACTS) fs.cpSync(path.join(dist, name), path.join(outDir, name), { recursive: true });
  const manifest = {
    version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    tag,
    commit,
    sha256: sha256(path.join(outDir, 'GuppySetup.exe')),
    built: new Date().toISOString(),
    fallback: 'dist'
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function main() {
  const commit = git(['rev-parse', `${tag}^{commit}`]);
  if (isCurrent(commit)) {
    console.log(`baseline ${tag} already up to date: ${outDir}`);
    return;
  }
  let manifest;
  try {
    manifest = build(commit);
  } catch (error) {
    console.error(`build of ${tag} failed (${error.message}), falling back to dist/`);
    manifest = fromDist(commit);
  }
  console.log(`baseline ${manifest.version} built from ${tag} (${manifest.commit.slice(0, 7)}): ${outDir}`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { baseDir, outDir, isCurrent, readManifest };
