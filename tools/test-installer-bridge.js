const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { UUID } = require('builder-util-runtime');

const root = path.join(__dirname, '..');
const electronSetup = path.join(root, 'dist', 'GuppySetup.exe');
const tauriSetup = path.join(root, 'dist-tauri', 'GuppySetup.exe');
const guid = UUID.v5('org.guppy.browser', UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));
const uninstall = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (cond, msg) => { if (!cond) throw new Error(msg); };
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const exists = (key) => { try { execFileSync('reg', ['query', key], { stdio: 'ignore' }); return true; } catch { return false; } };
const guppyKeys = () => Number(ps(`@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count`));
const target = (lnk) => ps(`(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}').TargetPath`);
const snapshot = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => { const s = fs.statSync(path.join(dir, f)); return `${f}|${s.size}|${s.mtimeMs}`; }).sort().join('\n') : '';

function run(exe, args, label, ms = 180000) {
  return new Promise((resolve, reject) => {
    const p = spawn(exe, args, { windowsVerbatimArguments: true, stdio: 'ignore' });
    const t = setTimeout(() => { try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} reject(new Error(`${label}: timeout`)); }, ms);
    p.on('error', (e) => { clearTimeout(t); reject(new Error(`${label}: ${e.message}`)); });
    p.on('exit', (code) => { clearTimeout(t); code === 0 ? resolve() : reject(new Error(`${label}: exit code ${code}`)); });
  });
}
async function until(cond, msg) { for (let i = 0; i < 60 && !cond(); i++) await sleep(1000); check(cond(), msg); }

async function main() {
  check(process.platform === 'win32', 'Windows only');
  check(fs.existsSync(electronSetup) && fs.existsSync(tauriSetup), 'dist/GuppySetup.exe or dist-tauri/GuppySetup.exe missing: run npm run installer and npm run installer:tauri');
  check(!exists(`${uninstall}\\${guid}`) && guppyKeys() === 0, 'Guppy is already installed: uninstall it first');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bridge-'));
  const dir = path.join(tmp, 'Guppy');
  const exe = path.join(dir, 'Guppy.exe');
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const lnks = [path.join(desktop, 'Guppy.lnk'), path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Guppy.lnk')];
  const strayDirs = [path.join(process.env.LOCALAPPDATA, 'Guppy'), path.join(process.env.LOCALAPPDATA, 'Programs', 'Guppy')];
  check(!lnks.some(fs.existsSync) && !strayDirs.some(fs.existsSync), 'a Guppy shortcut or install folder already exists: remove it first');
  const data = path.join(process.env.APPDATA, 'Guppy');
  const before = snapshot(data);
  try {
    await run(electronSetup, ['/S', `/D=${dir}`], 'electron installer');
    check(exists(`${uninstall}\\${guid}`) && fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), 'the Electron installer did not install');
    check(fs.existsSync(path.join(dir, 'resources', 'app.asar')), 'not an Electron install');
    console.log('Electron installed in', dir);

    await run(tauriSetup, ['/S'], 'tauri installer');
    check(!exists(`${uninstall}\\${guid}`), 'the Electron uninstall key is still there');
    check(guppyKeys() === 1, `expected one Guppy uninstall entry, found ${guppyKeys()}`);
    check(fs.existsSync(exe) && fs.existsSync(path.join(dir, 'uninstall.exe')), 'Tauri files missing from the Electron folder');
    check(!fs.existsSync(path.join(dir, 'resources', 'app.asar')) && !fs.existsSync(path.join(dir, 'Uninstall Guppy.exe')), 'Electron files left in the folder');
    check(fs.statSync(exe).size < 40 * 1048576, 'Guppy.exe is too large to be the Tauri binary');
    check(!strayDirs.some(fs.existsSync), 'a second install folder was created');
    for (const l of lnks) check(fs.existsSync(l) && path.resolve(target(l)).toLowerCase() === exe.toLowerCase(), `shortcut missing or wrong: ${l}`);
    check(snapshot(data) === before, '%APPDATA%\\Guppy changed');
    console.log('BRIDGE (Electron -> Tauri: one folder, one entry, Tauri exe, data kept): OK');

    const p = spawn(exe, [], { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, GUPPY_USER_DATA: path.join(tmp, 'userdata') } });
    let exited = null;
    p.on('exit', (c) => { exited = c; });
    await sleep(8000);
    try { execFileSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
    check(exited === null, `the Tauri Guppy.exe quit by itself (code ${exited})`);
    console.log('BRIDGE (launch): OK');

    await run(path.join(dir, 'uninstall.exe'), ['/S'], 'tauri uninstaller', 120000);
    await until(() => guppyKeys() === 0 && !fs.existsSync(exe), 'Guppy still installed after uninstall');
    for (const l of lnks) check(!fs.existsSync(l), `shortcut left behind: ${l}`);
    check(snapshot(data) === before, '%APPDATA%\\Guppy changed by the uninstall');
    console.log('BRIDGE TEST: OK');
  } finally {
    const un = path.join(dir, 'uninstall.exe');
    if (fs.existsSync(un)) { try { await run(un, ['/S'], 'cleanup', 120000); } catch (e) { console.error(e.message); } await sleep(3000); }
    const eun = path.join(dir, 'Uninstall Guppy.exe');
    if (fs.existsSync(eun)) { try { await run(eun, ['/S', '/KEEP_APP_DATA'], 'cleanup', 120000); } catch (e) { console.error(e.message); } await sleep(3000); }
    for (const l of lnks) fs.rmSync(l, { force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { console.error("temp folder not removed:", e.message); }
  }
}
main().then(() => process.exit(0), (e) => { console.error('BRIDGE TEST FAILED:', e.message); process.exit(1); });
