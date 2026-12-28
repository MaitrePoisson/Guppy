// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { execFileSync, spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeKey } = require('./make-update-key');
const { startUpdateServer } = require('./update-server');
const { launchApp } = require('../tests/helpers/launch');

const root = path.join(__dirname, '..');
const conf = require('../src-tauri/tauri.conf.json');
const current = conf.version;
const [maj, min, patch] = current.split('.').map(Number);
const NEWER = `${maj}.${min}.${patch + 1}`;
const LOWER = `${maj}.${min}.${patch ? patch - 1 : 0}`;
const PASSWORD = 'guppy-update-test';
const uninstallKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Guppy';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(cond, msg) { if (!cond) throw new Error(msg); }
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' }).trim();
const guppyKeys = () => Number(ps("@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count"));
const tauriCli = require.resolve('@tauri-apps/cli/tauri.js');
const node = (args, opts = {}) => execFileSync(process.execPath, args, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], timeout: 840000, ...opts });

function buildInstaller(version, pubkey, out) {
  const target = path.join(root, 'src-tauri', 'target', `ut-${version}`);
  if (!fs.existsSync(path.join(target, 'release'))) fs.cpSync(path.join(root, 'src-tauri', 'target', 'release'), path.join(target, 'release'), { recursive: true });
  const override = path.join(target, 'override.json');
  fs.writeFileSync(override, JSON.stringify({ version, plugins: { updater: { pubkey, dangerousInsecureTransportProtocol: true } } }));
  node([tauriCli, 'build', '--bundles', 'nsis', '--config', override], { env: { ...process.env, CARGO_TARGET_DIR: target } });
  const built = path.join(target, 'release', 'bundle', 'nsis', `Guppy_${version}_x64-setup.exe`);
  check(fs.existsSync(built), `${built} missing after tauri build`);
  fs.copyFileSync(built, out);
}

function run(exe, args, label) {
  const r = spawnSync(exe, args, { windowsVerbatimArguments: true, timeout: 180000 });
  check(r.status === 0, `${label}: exit code ${r.status}`);
}
const exeVersion = (exe) => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
const killTree = (pid) => { try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {  } };
const killInstalled = (dir) => ps(`Get-CimInstance Win32_Process -Filter "Name='Guppy.exe'" | Where-Object { $_.ExecutablePath -like '${dir}\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`);

async function session({ dir, profile, url, until, timeout = 60000, extraWait = 0 }) {
  const g = await launchApp({ exe: path.join(dir, 'Guppy.exe'), userDataDir: profile, language: 'en', env: { GUPPY_UPDATE_URL: url, GUPPY_UPDATE_DELAY_MS: '3000' } });
  const invoke = (c) => g.ui.evaluate((name) => window.__TAURI__.core.invoke(name), c);
  const states = [];
  const t0 = Date.now();
  for (;;) {
    const s = await invoke('update_get');
    if (!states.length || states.at(-1).status !== s.status) states.push(s);
    if (until(states)) break;
    check(Date.now() - t0 < timeout, `expected state not reached in ${timeout} ms (saw ${JSON.stringify(states)})`);
    await sleep(150);
  }
  await sleep(extraWait);
  return { g, invoke, states, statuses: states.map((s) => s.status), final: await invoke('update_get') };
}
async function until(cond, msg, ms = 120000) {
  const end = Date.now() + ms;
  while (!(await cond())) { check(Date.now() < end, msg); await sleep(1000); }
}
const stop = async (g) => { killTree(g.pid); await g.browser.close().catch(() => {}); await sleep(1500); };

async function main() {
  check(process.platform === 'win32', 'Windows only');
  check(guppyKeys() === 0, 'Guppy is already installed: uninstall it first, this test would overwrite it');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-upd-'));
  const dir = path.join(tmp, 'Guppy');
  const profile = path.join(tmp, 'profile');
  const desktop = ps("[Environment]::GetFolderPath('Desktop')");
  const lnks = [path.join(desktop, 'Guppy.lnk'), path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Guppy.lnk')];
  check(!lnks.some(fs.existsSync), 'a Guppy.lnk shortcut already exists on the Desktop or Start Menu: remove it first');
  const server = [];
  try {
    const key = makeKey({ out: path.join(tmp, 'test.key'), password: PASSWORD, writeConfig: false });
    const old = path.join(tmp, `Guppy_${current}.exe`); const newer = path.join(tmp, `Guppy_${NEWER}.exe`);
    node(['tools/build-ui.js']);
    buildInstaller(current, key.pubkey, old);
    buildInstaller(NEWER, key.pubkey, newer);
    const pkg = fs.readFileSync(newer);
    const name = 'GuppySetup.exe';
    const serve = async (opts) => { const s = await startUpdateServer({ name, pkg, ...opts }); server.push(s); return s; };
    console.log(`UPDATE (test builds ${current} and ${NEWER} with a throwaway key): OK`);

    run(old, ['/S', `/D=${dir}`], `installer ${current}`);
    const exe = path.join(dir, 'Guppy.exe');
    check(exeVersion(exe) === current, `installed exe is ${exeVersion(exe)}, expected ${current}`);

    for (const [label, opts] of [['tampered installer', { tamper: true }], ['wrong SHA-256', { badSignature: true }]]) {
      const s = await serve({ version: NEWER, ...opts });
      const r = await session({ dir, profile, url: `${s.url}/releases/latest`, until: (st) => st.some((x) => x.status === 'available') });
      check(await r.invoke('update_install') === true, `${label}: update_install refused`);
      await until(async () => (await r.invoke('update_get')).status === 'error', `${label}: no error`);
      const final = await r.invoke('update_get');
      check(await r.invoke('update_install') === false, `${label}: update_install accepted after the error`);
      await stop(r.g);
      await s.close();
      check(exeVersion(exe) === current, `${label}: exe is now ${exeVersion(exe)}`);
      console.log(`UPDATE (${label}: state error "${final.error}", still ${current}): OK`);
    }

    for (const version of [current, LOWER]) {
      const s = await serve({ version });
      const r = await session({ dir, profile, url: `${s.url}/releases/latest`, until: () => s.requests.includes('/releases/latest'), extraWait: 3000 });
      check(r.final.status === 'idle' && !r.statuses.some((x) => ['available', 'downloading', 'ready', 'error'].includes(x)), `${version}: ${JSON.stringify(r.final)} / ${r.statuses}`);
      check(!s.requests.includes('/' + name), `${version}: the package was downloaded`);
      await stop(r.g);
      await s.close();
    }
    console.log(`UPDATE (same or lower version than ${current}: no update): OK`);

    const s = await serve({ version: NEWER });
    const r = await session({ dir, profile, url: `${s.url}/releases/latest`, until: (st) => st.some((x) => x.status === 'available') });
    await sleep(3000);
    check(!s.requests.includes('/' + name), 'newer: downloaded before the user asked');
    check(r.final.version === NEWER && exeVersion(exe) === current, `newer: ${JSON.stringify(r.final)}, exe ${exeVersion(exe)}`);
    console.log(`UPDATE (${current} -> ${NEWER}: offered, nothing downloaded before the click): OK`);

    check(await r.invoke('update_install').catch(() => true) !== false, 'update_install refused an available update');
    await until(() => exeVersion(exe) === NEWER, `after update_install the exe is not ${NEWER}`);
    check(s.requests.includes('/' + name), 'newer: the installer was not requested');
    await sleep(5000);
    check(ps(`(Get-ItemProperty 'Registry::${uninstallKey}').DisplayVersion`) === NEWER && guppyKeys() === 1, `uninstall entry: version ${ps(`(Get-ItemProperty 'Registry::${uninstallKey}').DisplayVersion`)}, ${guppyKeys()} entries`);
    check(fs.existsSync(path.join(dir, 'uninstall.exe')) && fs.existsSync(path.join(profile, 'settings.json')), 'update: uninstaller or profile missing');
    killInstalled(dir);
    await stop(r.g);
    console.log(`UPDATE (update_install: installed exe is ${NEWER}, one uninstall entry, profile kept): OK`);
    console.log('UPDATE TEST: OK');
  } finally {
    for (const s of server) await s.close().catch(() => {});
    try { killInstalled(dir); } catch {  }
    await sleep(1500);
    const un = path.join(dir, 'uninstall.exe');
    if (fs.existsSync(un)) { try { run(un, ['/S'], 'cleanup'); } catch (e) { console.error(e.message); } for (let i = 0; i < 60 && fs.existsSync(un); i++) await sleep(1000); }
    for (const l of lnks) fs.rmSync(l, { force: true });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { console.error('temp folder not removed:', e.message); }
  }
}

main().then(() => process.exit(0), (e) => { console.error('UPDATE TEST FAILED:', e.message); process.exit(1); });
