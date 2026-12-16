// Installer test: silently installs dist/GuppySetup.exe into a temp folder, checks the result, launches Guppy, then uninstalls.
// Run after `npm run installer`. Writes to HKCU and the Desktop / Start Menu, hence the refusal if Guppy is already installed.
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UUID } = require('builder-util-runtime');

const root = path.join(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const setup = path.join(root, 'dist', 'GuppySetup.exe');
// Same derivation as electron-builder: UUID v5 of the appId (electron-builder.yml) in its own namespace.
const appId = /^appId:\s*(\S+)/m.exec(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8'))[1];
const guid = UUID.v5(appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
const regKey = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
// Registry value of the uninstall key ('' if missing).
function regValue(name) {
  try {
    const out = execFileSync('reg', ['query', regKey, '/v', name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const m = new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.*)$`, 'm').exec(out);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}
const regExists = () => { try { execFileSync('reg', ['query', regKey], { stdio: 'ignore' }); return true; } catch { return false; } };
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
async function checkLaunch(exe, profile) {
  const p = spawn(exe, [`--user-data-dir=${profile}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '', exited = null;
  p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (c) => { exited = c; });
  await sleep(8000);
  try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  check(exited === null, `Guppy.exe quit by itself within 8 s (code ${exited})`);
  check(!/Uncaught|FATAL|Error:/.test(err), `Guppy.exe wrote an error: ${err.slice(0, 300)}`);
}

async function main() {
  check(process.platform === 'win32', 'Windows only');
  check(fs.existsSync(setup), 'dist/GuppySetup.exe missing: run npm run installer');
  check(!regExists(), `Guppy is already installed (${regKey}): uninstall it first, this test would overwrite it`);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-inst-'));
  const dir = path.join(tmp, 'Guppy');
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const startMenu = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const lnks = [path.join(desktop, 'Guppy.lnk'), path.join(startMenu, 'Guppy.lnk')];
  // Before the try: the finally block must never delete shortcuts that were not made by this test.
  check(!lnks.some(fs.existsSync), 'a Guppy.lnk shortcut already exists on the Desktop or Start Menu: remove it first');
  try {
    await run(setup, ['/S', `/D=${dir}`], 'installer');
    console.log('installed in', dir);

    const exe = path.join(dir, 'Guppy.exe');
    check(fs.existsSync(exe), 'Guppy.exe missing from the install folder');
    check(fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), 'Uninstall Guppy.exe missing from the install folder');
    for (const l of lnks) {
      check(fs.existsSync(l), `shortcut not created: ${l}`);
      check(path.resolve(shortcutTarget(l)).toLowerCase() === exe.toLowerCase(), `shortcut ${l} does not point to ${exe}`);
    }
    check(regExists(), `uninstall key missing: ${regKey}`);
    for (const [k, v] of [['DisplayName', 'Guppy'], ['DisplayVersion', pkg.version], ['Publisher', 'Kyllian']]) {
      check(regValue(k) === v, `uninstall key ${k} = "${regValue(k)}", expected "${v}"`);
    }

    await checkLaunch(exe, path.join(tmp, 'userdata'));
    console.log('INSTALLER TEST (install + launch): OK');
  } finally {
    await cleanup(dir, lnks, tmp);
  }
}

// Uninstalls (silent) and waits until the folder and the key are gone; M32 turns this into a checked step.
async function cleanup(dir, lnks, tmp) {
  const un = path.join(dir, 'Uninstall Guppy.exe');
  if (fs.existsSync(un)) {
    try { await run(un, ['/S'], 'uninstaller', 120000); } catch (e) { console.error(e.message); }
    // The uninstaller relaunches itself from %TEMP% and returns early: poll for the key to disappear.
    for (let i = 0; i < 60 && regExists(); i++) await sleep(1000);
  }
  for (const l of lnks) fs.rmSync(l, { force: true });
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().then(() => process.exit(0), (e) => { console.error('INSTALLER TEST FAILED:', e.message); process.exit(1); });
