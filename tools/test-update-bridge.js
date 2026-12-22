// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron: electron } = require('playwright-core');
const { startUpdateServer } = require('./update-server');

const root = path.join(__dirname, '..');
const { ensureBaseline, baselineSetup: electronSetup } = require('./baseline');
const tauriSetup = path.join(root, 'dist-tauri', 'GuppySetup.exe');
const current = require('../package.json').version;
const [maj, min, patch] = current.split('.').map(Number);
const NEWER = `${maj}.${min}.${patch + 1}`;
const tauriData = path.join(process.env.APPDATA, 'org.guppy.browser');
const legacy = path.join(process.env.APPDATA, 'Guppy');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(cond, msg) { if (!cond) throw new Error(msg); }
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const guppyKeys = () => Number(ps("@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count"));
const running = (dir) => Number(ps(`@(Get-CimInstance Win32_Process -Filter "Name='Guppy.exe'" | Where-Object { $_.ExecutablePath -like '${dir}\\*' }).Count`));
const killInstalled = (dir) => ps(`Get-CimInstance Win32_Process -Filter "Name='Guppy.exe'" | Where-Object { $_.ExecutablePath -like '${dir}\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);
const shortcutTarget = (lnk) => ps(`(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}').TargetPath`);
const snapshot = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => { const st = fs.statSync(path.join(dir, f)); return `${f}|${st.isDirectory() ? 0 : st.size}|${st.mtimeMs}`; }).sort().join('\n');
async function until(cond, msg, ms = 120000) { for (let t = Date.now(); Date.now() - t < ms && !cond(); ) await sleep(1000); check(cond(), msg); }

function run(exe, args, label) {
  const r = spawnSync(exe, args, { windowsVerbatimArguments: true, timeout: 180000 });
  check(r.status === 0, `${label}: exit code ${r.status}`);
}

async function electronReady(dir, tmp, server) {
  run(electronSetup, ['/S', `/D=${dir}`], 'electron installer');
  check(fs.existsSync(path.join(dir, 'resources', 'app.asar')), 'not an Electron install');
  const env = { ...process.env, LOCALAPPDATA: path.join(tmp, 'local'), GUPPY_UPDATE_URL: server.url, GUPPY_UPDATE_DELAY_MS: '3000' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: path.join(dir, 'Guppy.exe'), args: [`--user-data-dir=${path.join(tmp, 'profile')}`], env, timeout: 30000 });
  const page = await app.firstWindow();
  await page.waitForFunction(() => !!window.guppy?.update);
  let state;
  for (let t = Date.now(); Date.now() - t < 90000 && state?.status !== 'ready'; await sleep(500)) state = await page.evaluate(() => window.guppy.update.get());
  check(state.status === 'ready', `update never became ready (last state ${JSON.stringify(state)}, requests ${server.requests})`);
  check(state.version === NEWER, `update state ${JSON.stringify(state)}, expected version ${NEWER}`);
  check(server.requests.includes('/latest.yml') && server.requests.includes('/GuppySetup.exe'), `requests: ${server.requests}`);
  return { app, page };
}

function checkBridged(dir, lnks, legacyBefore, label) {
  const exe = path.join(dir, 'Guppy.exe');
  check(guppyKeys() === 1, `${label}: expected one Guppy uninstall entry, found ${guppyKeys()}`);
  check(!fs.existsSync(path.join(dir, 'resources', 'app.asar')) && !fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), `${label}: Electron files left in the folder`);
  check(fs.statSync(exe).size < 40 * 1048576, `${label}: Guppy.exe is too large to be the Tauri binary`);
  check(fs.existsSync(path.join(dir, 'uninstall.exe')), `${label}: uninstall.exe missing`);
  check(ps(`(Get-ItemProperty 'Registry::HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Guppy').DisplayName`) === 'Guppy', `${label}: Tauri uninstall entry missing`);
  check(!fs.existsSync(path.join(process.env.LOCALAPPDATA, 'Programs', 'Guppy')), `${label}: a second install folder was created`);
  for (const l of lnks) check(fs.existsSync(l) && path.resolve(shortcutTarget(l)).toLowerCase() === exe.toLowerCase(), `${label}: shortcut missing or wrong: ${l}`);
  check(snapshot(legacy) === legacyBefore, `${label}: %APPDATA%\\Guppy changed`);
}

async function uninstall(dir) {
  run(path.join(dir, 'uninstall.exe'), ['/S'], 'tauri uninstaller');
  await until(() => guppyKeys() === 0 && !fs.existsSync(path.join(dir, 'Guppy.exe')), 'Guppy still installed after uninstall');
}

async function main() {
  check(process.platform === 'win32', 'Windows only');
  ensureBaseline();
  check(fs.existsSync(tauriSetup), 'dist-tauri/GuppySetup.exe missing: run npm run installer');
  check(guppyKeys() === 0, 'Guppy is already installed: uninstall it first, this test would overwrite it');
  check(!fs.existsSync(tauriData), `${tauriData} exists: this test would write into it, remove it first`);
  check(fs.existsSync(path.join(legacy, 'bookmarks.json')), `${legacy}\\bookmarks.json missing: nothing to check the migration against`);
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const lnks = [path.join(desktop, 'Guppy.lnk'), path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Guppy.lnk')];
  check(!lnks.some(fs.existsSync), 'a Guppy.lnk shortcut already exists on the Desktop or Start Menu: remove it first');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-brg-'));
  const dir = path.join(tmp, 'Guppy');
  fs.mkdirSync(path.join(tmp, 'local'));
  const legacyBefore = snapshot(legacy);
  const server = await startUpdateServer({ version: NEWER, pkg: fs.readFileSync(tauriSetup) });
  try {
    let { app } = await electronReady(dir, tmp, server);
    await app.close();
    await until(() => !fs.existsSync(path.join(dir, 'resources', 'app.asar')) && fs.existsSync(path.join(dir, 'uninstall.exe')), 'the Tauri installer did not replace the Electron build after the app was closed');
    await sleep(8000);
    checkBridged(dir, lnks, legacyBefore, 'on close');
    check(running(dir) === 0, 'on close: the app was started again without --force-run');
    console.log(`BRIDGE UPDATE (1.2.0 Electron -> Tauri on close: same folder, one entry, Tauri exe, shortcuts, data untouched): OK`);
    await uninstall(dir);
    check(!fs.existsSync(tauriData), 'on close: the Tauri data folder exists before any Tauri launch');

    let page;
    ({ app, page } = await electronReady(dir, tmp, server));
    await page.evaluate(() => window.guppy.update.install()).catch(() => {});
    await until(() => !fs.existsSync(path.join(dir, 'resources', 'app.asar')) && fs.existsSync(path.join(dir, 'uninstall.exe')), 'the Tauri installer did not replace the Electron build after "Restart to update"');
    await until(() => running(dir) > 0, 'after "Restart to update" the Tauri app was not started again', 60000);
    await until(() => fs.existsSync(path.join(tauriData, 'bookmarks.json')), 'the relaunched app did not migrate bookmarks.json', 60000);
    check(fs.readFileSync(path.join(tauriData, 'bookmarks.json'), 'utf8') === fs.readFileSync(path.join(legacy, 'bookmarks.json'), 'utf8'), 'migrated bookmarks.json differs from the original');
    checkBridged(dir, lnks, legacyBefore, 'restart');
    console.log('BRIDGE UPDATE (Restart to update: Tauri app started again, %APPDATA%\\Guppy migrated and untouched): OK');
    console.log('BRIDGE UPDATE TEST: OK');
  } finally {
    await server.close().catch(() => {});
    try { killInstalled(dir); } catch { }
    await sleep(1500);
    for (const [file, args] of [['uninstall.exe', ['/S']], ['Uninstall Guppy.exe', ['/S', '/KEEP_APP_DATA']]]) {
      const un = path.join(dir, file);
      if (!fs.existsSync(un)) continue;
      try { run(un, args, 'cleanup'); } catch (e) { console.error(e.message); }
      for (let i = 0; i < 60 && fs.existsSync(un); i++) await sleep(1000);
    }
    for (const l of lnks) fs.rmSync(l, { force: true });
    fs.rmSync(tauriData, { recursive: true, force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { console.error('temp folder not removed:', e.message); }
  }
}

main().then(() => process.exit(0), (e) => { console.error('BRIDGE UPDATE TEST FAILED:', e.message); process.exit(1); });
