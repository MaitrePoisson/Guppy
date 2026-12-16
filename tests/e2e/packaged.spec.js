const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { ROOT } = require('../helpers/launch');

const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Guppy.exe');

// Prerequisite: `npm run dist:dir` (run by check.sh in full mode before the e2e tests).
test('packaged binary: Guppy.exe launches and stays alive, isolated profile', { timeout: 60000, skip: !fs.existsSync(EXE) && 'dist/win-unpacked missing (npm run dist:dir)' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-pkg-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(EXE, [`--user-data-dir=${dir}`], { env, stdio: 'ignore' });
  let exited = null;
  child.on('exit', (c) => { exited = c; });
  try {
    // A broken binary exits within a few hundred ms; we wait for the process to write the profile.
    const t0 = Date.now();
    while (Date.now() - t0 < 6000 && !fs.existsSync(path.join(dir, 'Network'))) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 2500)); // leaves time for a startup crash to happen
    assert.strictEqual(exited, null, 'Guppy.exe exited prematurely (code ' + exited + ')');
    assert.ok(fs.existsSync(path.join(dir, 'Network')), 'the profile was not initialized');
    assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar')), 'app.asar missing');
    // Update feed written by electron-builder (read by electron-updater) and the library itself packed.
    const res = path.join(ROOT, 'dist', 'win-unpacked', 'resources');
    const feed = fs.readFileSync(path.join(res, 'app-update.yml'), 'utf8');
    assert.match(feed, /provider: github/);
    assert.match(feed, /owner: MaitrePoisson/);
    assert.ok(fs.readFileSync(path.join(res, 'app.asar')).includes('electron-updater'), 'electron-updater not packed');
  } finally {
    try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {}
  }
});
