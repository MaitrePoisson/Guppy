const { _electron: electron } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
// Folder for the tests' screenshots (set SHOTS_DIR to change it).
const SHOTS_DIR = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'guppy-shots');

// Launches Guppy with a temporary profile; close() kills the process tree if the clean shutdown fails.
// language: written into the profile's settings.json (other settings kept). Omitted: 'en' unless the profile already
// holds a choice (relaunches keep it); null: nothing written (first launch). locale: system locale (--lang). env: extra variables.
async function launchApp({ userDataDir, language, locale = 'en-US', env: extraEnv } = {}) {
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-'));
  if (language !== null) {
    const file = path.join(dir, 'settings.json');
    let stored = {};
    try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (language !== undefined || stored.language === undefined) fs.writeFileSync(file, JSON.stringify({ ...stored, language: language ?? 'en' }));
  }
  const env = { ...process.env, ...extraEnv };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [ROOT, `--user-data-dir=${dir}`, `--lang=${locale}`], env, timeout: 30000 });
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

// Captures the window (show+focus then capturePage, retried: fails before the first render) → SHOTS_DIR/<name>.png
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
