// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const TABS = 20;
const PASSES = Number(process.env.GUPPY_MEASURE_PASSES) || 3;
const MB = 1048576;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (text) => String(text || '').toLowerCase().replace(/\//g, '\\');

function sumTree(processes, rootPid, marker) {
  const children = new Map();
  for (const p of processes) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p);
  }
  const picked = new Map();
  const stack = processes.filter((p) => p.pid === rootPid);
  while (stack.length) {
    const p = stack.pop();
    if (picked.has(p.pid)) continue;
    picked.set(p.pid, p);
    stack.push(...(children.get(p.pid) || []));
  }
  const needle = norm(marker);
  for (const p of processes) {
    if (needle && norm(p.name) === 'msedgewebview2.exe' && norm(p.cmd).includes(needle)) picked.set(p.pid, p);
  }
  let bytes = 0;
  const types = {};
  for (const p of picked.values()) {
    bytes += p.wsp;
    const type = (/--type=([\w-]+)/.exec(p.cmd || '') || [])[1] || 'main';
    types[type] = (types[type] || 0) + p.wsp;
  }
  return { bytes, count: picked.size, types };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const SNAPSHOT = [
  '$perf = @{}; Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ForEach-Object { $perf[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate }',
  'Get-CimInstance Win32_Process | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = $_.Name; cmd = $_.CommandLine; wsp = [double]$perf[[int]$_.ProcessId] } } | ConvertTo-Json -Compress',
].join('; ');

function snapshot() {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', SNAPSHOT], { encoding: 'utf8', maxBuffer: 64 * MB, timeout: 120000 });
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function measureTree(pid, marker) {
  return sumTree(snapshot(), pid, marker);
}

function leftovers(marker) {
  const needle = norm(marker);
  return snapshot().filter((p) => norm(p.cmd).includes(needle) && p.pid !== process.pid && !/powershell/i.test(p.name));
}

async function waitGone(marker, timeout = 30000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const left = leftovers(marker);
    if (!left.length) return;
    if (Date.now() > deadline) {
      for (const p of left) spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
      await sleep(2000);
      const still = leftovers(marker);
      if (still.length) throw new Error(`orphan processes after ${marker}: ${still.map((p) => `${p.name}#${p.pid}`).join(', ')}`);
      return;
    }
    await sleep(500);
  }
}

function pages() {
  const body = (n) => `<!doctype html><meta charset="utf-8"><title>Page ${n}</title><h1>Page ${n}</h1>` + Array.from({ length: 40 }, (_, i) => `<p>Line ${i} of page ${n}: ${'lorem ipsum '.repeat(12)}</p>`).join('');
  return http.createServer((request, response) => {
    const n = Number((/^\/p(\d+)/.exec(request.url) || [])[1]) || 0;
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(body(n));
  });
}

async function until(fn, timeout, label) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out: ${label}`);
    await sleep(200);
  }
}

async function launchElectron(setup, dir) {
  const { _electron } = require('playwright-core');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ executablePath: path.join(setup.unpacked, 'Guppy.exe'), args: [`--user-data-dir=${dir}`, '--lang=en-US'], env, timeout: 60000 });
  const ui = await app.firstWindow();
  await ui.waitForFunction(() => window.guppy && window.guppy.tabs, null, { timeout: 30000 });
  return {
    pid: app.process().pid,
    ui,
    async close() {
      await Promise.race([app.close().catch(() => {}), sleep(8000)]);
      spawnSync('taskkill', ['/PID', String(app.process().pid), '/T', '/F'], { stdio: 'ignore' });
    },
  };
}

async function launchTauri(exe, dir, env) {
  const { launchApp } = require('../tests/helpers/launch');
  const g = await launchApp({ exe, userDataDir: dir, language: 'en', env, timeout: 60000 });
  return { pid: g.pid, ui: g.ui, close: () => g.close() };
}

async function openTabs(ui, base) {
  const first = (await ui.evaluate(() => window.guppy.tabs.list()))[0];
  await ui.evaluate(([id, url]) => window.guppy.tabs.navigate(id, url), [first.id, `${base}p1`]);
  for (let n = 2; n <= TABS; n++) await ui.evaluate((url) => window.guppy.tabs.create(url), `${base}p${n}`);
  await until(async () => {
    const tabs = await ui.evaluate(() => window.guppy.tabs.list());
    return tabs.length === TABS && tabs.every((t) => !t.loading && t.url.startsWith(base));
  }, 90000, `${TABS} tabs loaded`);
}

async function sleeping(ui, count) {
  await until(async () => (await ui.evaluate(() => window.guppy.tabs.list())).filter((t) => t.discarded).length >= count, 60000, 'tabs asleep');
}

async function runOnce({ launch, base, sleepEnv }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-measure-'));
  let app;
  try {
    app = await launch(dir, sleepEnv);
    await openTabs(app.ui, base);
    if (sleepEnv) await sleeping(app.ui, TABS - 1);
    await sleep(5000);
    return measureTree(app.pid, dir);
  } finally {
    if (app) await app.close().catch(() => {});
    await waitGone(dir);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

function folderSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? folderSize(full) : fs.statSync(full).size;
  }
  return total;
}

function installedTauriSize(setup) {
  const registry = "@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count";
  const existing = Number(spawnSync('powershell', ['-NoProfile', '-Command', registry], { encoding: 'utf8' }).stdout);
  if (existing) throw new Error('Guppy is installed on this computer: uninstall it first, the weight measure installs the Tauri setup into a temporary folder');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-measure-install-')), 'Guppy');
  try {
    const run = spawnSync(setup, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true, timeout: 180000 });
    if (run.status !== 0) throw new Error(`the Tauri setup exited with ${run.status}`);
    return folderSize(dir);
  } finally {
    const un = path.join(dir, 'uninstall.exe');
    if (fs.existsSync(un)) spawnSync(un, ['/S'], { windowsVerbatimArguments: true, timeout: 120000 });
    const deadline = Date.now() + 60000;
    while (fs.existsSync(path.join(dir, 'Guppy.exe')) && Date.now() < deadline) execFileSync(process.execPath, ['-e', 'setTimeout(() => {}, 1000)']);
    fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  }
}

function weights(electron, tauri) {
  const size = (file) => fs.statSync(file).size;
  return {
    electron: { installer: size(electron.setup), mainExe: size(path.join(electron.unpacked, 'Guppy.exe')), installedFolder: folderSize(electron.unpacked) },
    tauri: { installer: size(tauri.setup), mainExe: size(tauri.exe), installedFolder: installedTauriSize(tauri.setup) },
  };
}

function table(result) {
  const mb = (bytes) => (bytes / MB).toFixed(1);
  const e = result.electron;
  const t = result.tauri;
  const w = result.weights;
  const line = (label, ea, ta) => `| ${label} | ${mb(ea)} MiB | ${mb(ta)} MiB | ${(((ta - ea) / ea) * 100).toFixed(0)} % |`;
  return [
    '| Measure | Electron 1.2.0 | Tauri | Change |',
    '| --- | --- | --- | --- |',
    line(`Private memory, ${TABS} tabs loaded (median of ${PASSES})`, e.loaded.median, t.loaded.median),
    line('Private memory, tabs asleep', e.asleep.median, t.asleep.median),
    `| Processes, ${TABS} tabs loaded | ${e.loaded.count} | ${t.loaded.count} | |`,
    `| Processes, tabs asleep | ${e.asleep.count} | ${t.asleep.count} | |`,
    line('Installer', w.electron.installer, w.tauri.installer),
    line('Main executable', w.electron.mainExe, w.tauri.mainExe),
    line('Installed folder', w.electron.installedFolder, w.tauri.installedFolder),
  ].join('\n');
}

function summary(samples) {
  return { bytes: samples.map((s) => s.bytes), counts: samples.map((s) => s.count), types: samples.at(-1).types, median: median(samples.map((s) => s.bytes)), count: median(samples.map((s) => s.count)) };
}

async function main() {
  const { ensureBaseline } = require('./baseline');
  const { outDir } = require('./build-electron-baseline');
  ensureBaseline();
  const electron = { setup: path.join(outDir, 'GuppySetup.exe'), unpacked: path.join(outDir, 'win-unpacked') };
  const tauri = { setup: path.join(ROOT, 'dist-tauri', 'GuppySetup.exe'), exe: path.join(ROOT, 'src-tauri', 'target', 'release', 'Guppy.exe') };
  for (const file of [electron.setup, electron.unpacked, tauri.setup, tauri.exe]) if (!fs.existsSync(file)) throw new Error(`missing: ${file}`);

  const server = pages();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const samples = { electron: [], tauriLoaded: [], tauriAsleep: [] };
  try {
    for (let pass = 1; pass <= PASSES; pass++) {
      samples.electron.push(await runOnce({ base, launch: (dir) => launchElectron(electron, dir) }));
      samples.tauriLoaded.push(await runOnce({ base, launch: (dir) => launchTauri(tauri.exe, dir) }));
      samples.tauriAsleep.push(await runOnce({ base, launch: (dir, env) => launchTauri(tauri.exe, dir, env), sleepEnv: { GUPPY_DISCARD_MS: '3000' } }));
      const show = (sample) => Object.entries(sample.types).map(([k, v]) => `${k} ${(v / MB).toFixed(0)}`).join(', ');
      console.log(`  electron: ${show(samples.electron.at(-1))}\n  tauri: ${show(samples.tauriLoaded.at(-1))}\n  tauri asleep: ${show(samples.tauriAsleep.at(-1))}`);
      console.log(`pass ${pass}/${PASSES}: electron ${(samples.electron.at(-1).bytes / MiB).toFixed(0)} MiB, tauri ${(samples.tauriLoaded.at(-1).bytes / MiB).toFixed(0)} MiB, tauri asleep ${(samples.tauriAsleep.at(-1).bytes / MiB).toFixed(0)} MiB`);
    }
  } finally {
    server.close();
  }
  const electronLoaded = summary(samples.electron);
  const result = {
    measured: new Date().toISOString(),
    os: `${os.type()} ${os.release()}`,
    tabs: TABS,
    passes: PASSES,
    electron: { version: require(path.join(outDir, 'manifest.json')).version, loaded: electronLoaded, asleep: electronLoaded },
    tauri: { version: require('../src-tauri/tauri.conf.json').version, loaded: summary(samples.tauriLoaded), asleep: summary(samples.tauriAsleep) },
    weights: weights(electron, tauri),
  };
  fs.writeFileSync(path.join(ROOT, 'docs', 'measurements.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(table(result));
}

module.exports = { sumTree, median, table };

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
