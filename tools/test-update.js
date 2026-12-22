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
const sign = (file, keyFile) => { node([tauriCli, 'signer', 'sign', '-f', keyFile, '-p', PASSWORD, file]); return fs.readFileSync(file + '.sig', 'utf8').trim(); };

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
    const other = makeKey({ out: path.join(tmp, 'other.key'), password: PASSWORD, writeConfig: false });
    const old = path.join(tmp, `Guppy_${current}.exe`); const newer = path.join(tmp, `Guppy_${NEWER}.exe`);
    node(['tools/build-ui.js']);
    buildInstaller(current, key.pubkey, old);
    buildInstaller(NEWER, key.pubkey, newer);
    const sig = sign(newer, key.privateKeyFile);
    const otherSig = sign(newer, other.privateKeyFile);
    const pkg = fs.readFileSync(newer);
    const name = path.basename(newer);
    const serve = async (opts) => { const s = await startUpdateServer({ name, pkg, ...opts }); server.push(s); return s; };
    console.log(`UPDATE (test builds ${current} and ${NEWER} signed with a throwaway key): OK`);

    run(old, ['/S', `/D=${dir}`], `installer ${current}`);
    const exe = path.join(dir, 'Guppy.exe');
    check(exeVersion(exe) === current, `installed exe is ${exeVersion(exe)}, expected ${current}`);

    for (const [label, opts] of [['tampered installer', { version: NEWER, signature: sig, tamper: true }], ['signature of another key', { version: NEWER, signature: otherSig }]]) {
      const s = await serve(opts);
      const r = await session({ dir, profile, url: `${s.url}/latest.json`, until: (st) => st.some((x) => x.status === 'error') });
      check(!r.statuses.includes('ready') && r.final.status === 'error', `${label}: expected error and never ready, got ${JSON.stringify(r.final)} / ${r.statuses}`);
      check(await r.invoke('update_install') === false, `${label}: update_install accepted`);
      await stop(r.g);
      await s.close();
      check(exeVersion(exe) === current, `${label}: exe is now ${exeVersion(exe)}`);
      console.log(`UPDATE (${label}: state error "${r.final.error}", never ready, still ${current}): OK`);
    }

    for (const version of [current, LOWER]) {
      const s = await serve({ version, signature: sig });
      const r = await session({ dir, profile, url: `${s.url}/latest.json`, until: () => s.requests.includes('/latest.json'), extraWait: 3000 });
      check(r.final.status === 'idle' && !r.statuses.some((x) => ['available', 'downloading', 'ready', 'error'].includes(x)), `${version}: ${JSON.stringify(r.final)} / ${r.statuses}`);
      check(!s.requests.includes('/' + name), `${version}: the package was downloaded`);
      await stop(r.g);
      await s.close();
    }
    console.log(`UPDATE (same or lower version than ${current}: no update): OK`);

    const s = await serve({ version: NEWER, signature: sig });
    const feed = `${s.url}/latest.json`;
    let r = await session({ dir, profile, url: feed, until: (st) => st.some((x) => x.status === 'ready') });
    check(r.final.status === 'ready' && r.final.version === NEWER, `newer: states ${r.statuses}, final ${JSON.stringify(r.final)}`);
    check(s.requests.includes('/' + name), 'newer: the installer was not requested');
    await sleep(2000);
    check(exeVersion(exe) === current, `newer: the exe changed before any install (${exeVersion(exe)})`);
    execFileSync('taskkill', ['/PID', String(r.g.pid)], { stdio: 'ignore' });
    await sleep(5000);
    await stop(r.g);
    check(exeVersion(exe) === current && fs.existsSync(path.join(dir, 'uninstall.exe')), `newer: closing the app installed something (${exeVersion(exe)})`);
    console.log(`UPDATE (${current} -> ${NEWER}: detected, downloaded, signature verified, ready; closing the app installs nothing): OK`);

    r = await session({ dir, profile, url: feed, until: (st) => st.some((x) => x.status === 'ready') });
    check(await r.invoke('update_install').catch(() => true) !== false, 'update_install refused a ready update');
    const t0 = Date.now();
    while (exeVersion(exe) !== NEWER && Date.now() - t0 < 120000) await sleep(1000);
    check(exeVersion(exe) === NEWER, `after update_install the exe is ${exeVersion(exe)}, expected ${NEWER}`);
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
