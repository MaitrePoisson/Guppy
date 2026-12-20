// Installer test, in three parts (all by default, or name some: `electron`, `tauri`, `bridge`; `--wizard` drives the Electron wizard):
//   electron / tauri: silent install into a temp folder, launch, update by reinstalling, uninstall (needs `npm run installer` / `npm run installer:tauri`);
//   bridge: the Tauri installer over an Electron install replaces it in the same folder with one uninstall entry.
// Writes to HKCU and the Desktop / Start Menu, hence the refusal if Guppy is already installed.
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UUID } = require('builder-util-runtime');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const uninstallRoot = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
// Same derivation as electron-builder: UUID v5 of the appId (electron-builder.yml) in its own namespace.
const appId = /^appId:\s*(\S+)/m.exec(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))[1];
const guid = UUID.v5(appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
const regKey = `${uninstallRoot}\\${guid}`;
const wizard = process.argv.includes('--wizard');
const defaultDir = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Guppy');
const flavors = {
  electron: { setup: process.env.GUPPY_ELECTRON_SETUP || path.join(root, 'dist', 'GuppySetup.exe'), key: regKey, uninstaller: 'Uninstall Guppy.exe', build: 'npm run installer', launch: (profile) => ({ args: [`--user-data-dir=${profile}`], env: {} }) },
  tauri: { setup: path.join(root, 'dist-tauri', 'GuppySetup.exe'), key: `${uninstallRoot}\\Guppy`, uninstaller: 'uninstall.exe', build: 'npm run installer:tauri', launch: (profile) => ({ args: [], env: { GUPPY_USER_DATA: profile, WEBVIEW2_USER_DATA_FOLDER: path.join(profile, 'webview2') } }) },
};
const setup = flavors.electron.setup;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
// Registry value of the uninstall key ('' if missing).
function regValue(key, name) {
  try {
    const out = execFileSync('reg', ['query', key, '/v', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, 'm').exec(out);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}
const regExists = (key = regKey) => { try { execFileSync('reg', ['query', key], { stdio: 'ignore' }); return true; } catch { return false; } };
const guppyKeys = () => Number(ps("@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count"));
const snapshot = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => { const st = fs.statSync(path.join(dir, f)); return `${f}|${st.size}|${st.mtimeMs}`; }).sort().join('\n') : '';
async function until(cond, msg) { for (let i = 0; i < 60 && !cond(); i++) await sleep(1000); check(cond(), msg); }
const shortcutTarget = (lnk) => ps(`(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}').TargetPath`);

function fail(msg) { throw new Error(msg); }
function check(cond, msg) { if (!cond) fail(msg); }

// Runs an installer / uninstaller and waits for it to finish (timeout → kill and fail).
function run(exe, args, label, ms = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsVerbatimArguments: true, stdio: 'ignore' });
    const t = setTimeout(() => { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} reject(new Error(`${label}: timeout after ${ms / 1000} s`)); }, ms);
    p.on('error', (e) => { clearTimeout(t); reject(new Error(`${label}: ${e.message}`)); });
    p.on('exit', (code) => { clearTimeout(t); code === 0 ? resolve() : reject(new Error(`${label}: exit code ${code}`)); });
  });
}

// Launches Guppy with a throwaway profile and checks it stays alive for 8 s without printing an error.
async function checkLaunch(exe, profile, flavor = flavors.electron) {
  const { args, env } = flavor.launch(profile);
  const p = spawn(exe, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, ...env } });
  let err = '', exited = null;
  p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (c) => { exited = c; });
  await sleep(8000);
  try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  check(exited === null, `Guppy.exe quit by itself within 8 s (code ${exited})`);
  check(!/Uncaught|FATAL|Error:/.test(err), `Guppy.exe wrote an error: ${err.slice(0, 300)}`);
}

// Files, shortcuts and uninstall key of a complete install.
function checkInstalled(dir, lnks, flavor = flavors.electron) {
  const exe = path.join(dir, 'Guppy.exe');
  check(fs.existsSync(exe), 'Guppy.exe missing from the install folder');
  check(fs.existsSync(path.join(dir, flavor.uninstaller)), `${flavor.uninstaller} missing from the install folder`);
  for (const l of lnks) {
    check(fs.existsSync(l), `shortcut not created: ${l}`);
    check(path.resolve(shortcutTarget(l)).toLowerCase() === exe.toLowerCase(), `shortcut ${l} does not point to ${exe}`);
  }
  check(regExists(flavor.key), `uninstall key missing: ${flavor.key}`);
  for (const [k, v] of [['DisplayName', 'Guppy'], ['DisplayVersion', pkg.version], ['Publisher', 'Kyllian']]) {
    check(regValue(flavor.key, k) === v, `uninstall key ${k} = "${regValue(flavor.key, k)}", expected "${v}"`);
  }
}

// Drives the real wizard (tools/wizard-capture.ps1): French pages with screenshots, then cancellation leaves nothing behind.
async function wizardTest(tmp, dir, lnks) {
  const shots = path.join(root, '.athanor', 'screenshots', 'installer');
  const drive = (extra, dirArg) => execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'wizard-capture.ps1'),
    '-Setup', setup, '-Dir', dirArg, '-Out', shots, ...extra], { encoding: 'utf8', timeout: 240000 });
  const nothingLeft = (what) => {
    check(!regExists(), `${what}: uninstall key created`);
    check(!fs.existsSync(defaultDir), `${what}: ${defaultDir} was created`);
    for (const l of lnks) check(!fs.existsSync(l), `${what}: shortcut created: ${l}`);
  };
  check(!fs.existsSync(defaultDir), `${defaultDir} already exists: remove it first`);

  // Cancel button on the folder page, default folder (no /D): nothing is created.
  let out = drive(['-CancelAt', 'directory'], '');
  check(/CANCELLED exit=1/.test(out), 'Cancel did not end the installer with exit code 1');
  nothingLeft('Cancel button');
  // Installer killed before the copy: nothing is created either.
  const p = spawn(setup, [], { stdio: 'ignore' });
  await sleep(4000);
  execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  await sleep(1000);
  nothingLeft('taskkill before the copy');
  console.log('WIZARD (cancel + kill leave nothing): OK');

  // Full run: every page in French, folder field editable, "Lancer Guppy" ticked by default (the script unticks it). // check-english: allow
  out = drive([], dir);
  const has = (re, msg) => check(re.test(out), `wizard: ${msg}`);
  has(/PAGE welcome \| title=Installation de Guppy .*Annuler/, 'welcome page not in French');
  has(/PAGE directory .*Choisissez le dossier d'installation.*Espace requis.*Edit\|.*Guppy\s+\(enabled=True, readonly=False\)/, 'folder page: French text, required space or editable folder field missing'); // check-english: allow
  has(/PAGE progress .*Installation en cours/, 'progress page not in French');
  has(/PAGE finish .*Fin de l'installation de Guppy.*Lancer Guppy/s, 'finish page: title or "Lancer Guppy" box missing'); // check-english: allow
  has(/RUNBOX checked=1/, '"Lancer Guppy" box not ticked by default'); // check-english: allow
  has(/FINISHED exit=0/, 'wizard did not finish cleanly');
  checkInstalled(dir, lnks);
  await run(path.join(dir, 'Uninstall Guppy.exe'), ['/S'], 'uninstaller', 120000);
  for (let i = 0; i < 60 && regExists(); i++) await sleep(1000);
  check(!regExists(), 'uninstall key still present after uninstall');
  console.log('WIZARD (pages + install): OK, screenshots in .athanor/screenshots/installer-*.png');
}

// Install, launch, update by reinstalling over the same folder, uninstall: the three cases, for one installer.
async function lifecycle(name, tmp, lnks) {
  const f = flavors[name];
  const dir = path.join(tmp, name, 'Guppy');
  const exe = path.join(dir, 'Guppy.exe');
  const profile = path.join(tmp, `${name}-userdata`);
  const tag = name.toUpperCase();

  await run(f.setup, ['/S', `/D=${dir}`], `${name} installer`);
  console.log('installed in', dir);
  checkInstalled(dir, lnks, f);
  await checkLaunch(exe, profile, f);
  console.log(`${tag} INSTALLER TEST (install + launch): OK`);

  // Update simulation: reinstall over the same folder; the profile (never the real one) must survive.
  const marker = path.join(profile, 'installer-test-marker.txt');
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(marker, 'keep me');
  await run(f.setup, ['/S', `/D=${dir}`], `${name} installer (update)`);
  checkInstalled(dir, lnks, f);
  check(fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === 'keep me', 'profile marker lost or changed by the update');
  check(guppyKeys() === 1, `expected one Guppy uninstall key after the update, found ${guppyKeys()}`);
  await checkLaunch(exe, profile, f);
  console.log(`${tag} INSTALLER TEST (update over existing install): OK`);

  // Uninstall: the uninstaller may relaunch itself from %TEMP% and return early, so poll for the end.
  await run(path.join(dir, f.uninstaller), ['/S'], `${name} uninstaller`, 120000);
  await until(() => !regExists(f.key) && !fs.existsSync(exe), 'Guppy still installed after uninstall');
  check(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, `install folder not empty after uninstall: ${fs.existsSync(dir) ? fs.readdirSync(dir).join(', ') : ''}`);
  for (const l of lnks) check(!fs.existsSync(l), `shortcut still present after uninstall: ${l}`);
  check(fs.existsSync(marker), 'profile marker deleted by the uninstaller');
  console.log(`${tag} INSTALLER TEST (uninstall): OK`);
}

// The Tauri installer run (without /D) over an Electron install: same folder, one uninstall entry, Tauri files only, data kept.
async function bridge(tmp, lnks) {
  const dir = path.join(tmp, 'bridge', 'Guppy');
  const exe = path.join(dir, 'Guppy.exe');
  const strayDirs = [path.join(process.env.LOCALAPPDATA, 'Guppy'), defaultDir];
  check(!strayDirs.some(fs.existsSync), 'a Guppy install folder already exists: remove it first');
  const data = path.join(process.env.APPDATA, 'Guppy');
  const before = snapshot(data);

  await run(flavors.electron.setup, ['/S', `/D=${dir}`], 'electron installer');
  check(regExists(regKey) && fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), 'the Electron installer did not install');
  check(fs.existsSync(path.join(dir, 'resources', 'app.asar')), 'not an Electron install');
  await run(flavors.tauri.setup, ['/S'], 'tauri installer');
  check(!regExists(regKey), 'the Electron uninstall key is still there');
  check(guppyKeys() === 1, `expected one Guppy uninstall entry, found ${guppyKeys()}`);
  check(fs.existsSync(exe) && fs.existsSync(path.join(dir, 'uninstall.exe')), 'Tauri files missing from the Electron folder');
  check(!fs.existsSync(path.join(dir, 'resources', 'app.asar')) && !fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), 'Electron files left in the folder');
  check(fs.statSync(exe).size < 40 * 1048576, 'Guppy.exe is too large to be the Tauri binary');
  check(!strayDirs.some(fs.existsSync), 'a second install folder was created');
  for (const l of lnks) check(fs.existsSync(l) && path.resolve(shortcutTarget(l)).toLowerCase() === exe.toLowerCase(), `shortcut missing or wrong: ${l}`);
  check(snapshot(data) === before, '%APPDATA%\\Guppy changed');
  console.log('BRIDGE (Electron -> Tauri: one folder, one entry, Tauri exe, data kept): OK');

  await checkLaunch(exe, path.join(tmp, 'bridge-userdata'), flavors.tauri);
  console.log('BRIDGE (launch): OK');

  await run(path.join(dir, 'uninstall.exe'), ['/S'], 'tauri uninstaller', 120000);
  await until(() => guppyKeys() === 0 && !fs.existsSync(exe), 'Guppy still installed after uninstall');
  for (const l of lnks) check(!fs.existsSync(l), `shortcut left behind: ${l}`);
  check(snapshot(data) === before, '%APPDATA%\\Guppy changed by the uninstall');
  console.log('BRIDGE TEST: OK');
}

async function main() {
  check(process.platform === 'win32', 'Windows only');
  const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const todo = wizard ? ['wizard'] : names.length ? names : ['electron', 'tauri', 'bridge'];
  for (const n of todo) check(['wizard', 'bridge', ...Object.keys(flavors)].includes(n), `unknown part: ${n}`);
  for (const f of new Set(todo.flatMap((n) => n === 'bridge' ? ['electron', 'tauri'] : n === 'wizard' ? ['electron'] : [n]))) {
    check(fs.existsSync(flavors[f].setup), `${path.relative(root, flavors[f].setup)} missing: run ${flavors[f].build}`);
  }
  check(!regExists(regKey) && guppyKeys() === 0, 'Guppy is already installed: uninstall it first, this test would overwrite it');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-inst-'));
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const startMenu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const lnks = [path.join(desktop, 'Guppy.lnk'), path.join(startMenu, 'Guppy.lnk')];
  // Before the try: the finally block must never delete shortcuts that were not made by this test.
  check(!lnks.some(fs.existsSync), 'a Guppy.lnk shortcut already exists on the Desktop or Start Menu: remove it first');
  try {
    for (const n of todo) {
      if (n === 'wizard') await wizardTest(tmp, path.join(tmp, 'wizard', 'Guppy'), lnks);
      else if (n === 'bridge') await bridge(tmp, lnks);
      else await lifecycle(n, tmp, lnks);
    }
    console.log('INSTALLER TEST: OK');
  } finally {
    await cleanup(tmp, lnks);
  }
}

// Safety net after a failure: uninstalls whatever is left (keeping %APPDATA%\Guppy), then removes shortcuts and the temp folder.
async function cleanup(tmp, lnks) {
  for (const dir of ['electron', 'tauri', 'bridge', 'wizard'].map((n) => path.join(tmp, n, 'Guppy'))) {
    for (const [file, args] of [['uninstall.exe', ['/S']], ['Uninstall Guppy.exe', ['/S', '/KEEP_APP_DATA']]]) {
      const un = path.join(dir, file);
      if (!fs.existsSync(un)) continue;
      try { await run(un, args, 'cleanup', 120000); } catch (e) { console.error(e.message); }
      for (let i = 0; i < 60 && fs.existsSync(un); i++) await sleep(1000);
    }
  }
  for (const l of lnks) fs.rmSync(l, { force: true });
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { console.error('temp folder not removed:', e.message); }
}

main().then(() => process.exit(0), (e) => { console.error('INSTALLER TEST FAILED:', e.message); process.exit(1); });
