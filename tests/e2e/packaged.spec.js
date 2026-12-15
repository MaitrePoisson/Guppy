const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { ROOT } = require('../helpers/launch');

const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Guppy.exe');

// Prérequis : `npm run dist:dir` (lancé par check.sh en mode complet avant les e2e).
test('binaire empaqueté : Guppy.exe se lance et reste vivant, profil isolé', { timeout: 60000, skip: !fs.existsSync(EXE) && 'dist/win-unpacked absent (npm run dist:dir)' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-pkg-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(EXE, [`--user-data-dir=${dir}`], { env, stdio: 'ignore' });
  let exited = null;
  child.on('exit', (c) => { exited = c; });
  try {
    // Un binaire cassé quitte en quelques centaines de ms ; on attend l'écriture du profil par le process.
    const t0 = Date.now();
    while (Date.now() - t0 < 6000 && !fs.existsSync(path.join(dir, 'Network'))) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 2500)); // laisse le temps à un crash de démarrage de se produire
    assert.strictEqual(exited, null, 'Guppy.exe a quitté prématurément (code ' + exited + ')');
    assert.ok(fs.existsSync(path.join(dir, 'Network')), 'le profil n\'a pas été initialisé');
    assert.ok(fs.existsSync(path.join(ROOT, 'dist', 'win-unpacked', 'resources', 'app.asar')), 'app.asar manquant');
  } finally {
    try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {}
  }
});
