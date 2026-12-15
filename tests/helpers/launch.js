const { _electron: electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// Dossier des captures d'écran des tests (SHOTS_DIR pour le changer).
const SHOTS_DIR = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'guppy-shots');

// Lance Guppy avec un profil temporaire ; close() tue l'arbre de processus si l'arrêt propre échoue.
async function launchApp({ userDataDir } = {}) {
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [ROOT, `--user-data-dir=${dir}`], env, timeout: 30000 });
  const pid = app.process().pid;
  return {
    app,
    dir,
    async close() {
      try {
        await Promise.race([app.close(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
      } catch {
        try { execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }); } catch {}
      }
    },
  };
}

// Capture la fenêtre (show+focus puis capturePage, réessayé : échoue avant le premier rendu) → SHOTS_DIR/<name>.png
async function capture(g, name) {
  let err;
  for (let i = 0; i < 20; i++) {
    try {
      const b64 = await g.app.evaluate(async ({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w.show(); w.focus();
        return (await w.webContents.capturePage()).toPNG().toString('base64');
      });
      fs.mkdirSync(SHOTS_DIR, { recursive: true });
      fs.writeFileSync(path.join(SHOTS_DIR, name + '.png'), Buffer.from(b64, 'base64'));
      return;
    } catch (e) { err = e; await new Promise((r) => setTimeout(r, 250)); }
  }
  throw err;
}

module.exports = { launchApp, capture, ROOT, SHOTS_DIR };
