// Update test: the packaged app (dist/win-unpacked, from `npm run dist:dir`) against a local update server (tools/update-server.js).
// Proves: a higher version is detected, downloaded, checked against its sha512 and reported `ready`; a forged package (bytes changed, sha512
// unchanged) is rejected; the same or a lower version is ignored; an unreachable server does not crash; `autoUpdate=false` sends no request.
// The update is NEVER installed: the app is killed (no quit hook), nothing leaves the project (LOCALAPPDATA and the profile are in .update-test/).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { _electron: electron } = require('playwright-core');
const { startUpdateServer, sha512 } = require('./update-server');

const root = path.join(__dirname, '..');
const EXE = path.join(root, 'dist', 'win-unpacked', 'Guppy.exe');
const work = path.join(root, '.update-test');
const current = require('../package.json').version;
const [maj, min] = current.split('.').map(Number);
const NEWER = `${maj}.${min + 1}.0`;
const DELAY = '3000'; // first check this long after start: leaves time to subscribe to the state changes
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(cond, msg) { if (!cond) throw new Error(msg); }

// Runs the packaged app on a fresh profile and cache; `until(states, page)` says when to stop watching. Returns what was seen.
async function scenario(name, { url, settings, until, extraWait = 0, timeout = 60000 }) {
  const dir = path.join(work, name);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  const local = path.join(dir, 'local'); const profile = path.join(dir, 'profile');
  fs.mkdirSync(local, { recursive: true }); fs.mkdirSync(profile, { recursive: true });
  if (settings) fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify(settings));
  const env = { ...process.env, LOCALAPPDATA: local, GUPPY_UPDATE_URL: url, GUPPY_UPDATE_DELAY_MS: DELAY };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ executablePath: EXE, args: [`--user-data-dir=${profile}`], env, timeout: 30000 });
  const pid = app.process().pid;
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => !!window.guppy?.update);
    await page.evaluate(() => { window.__states = []; window.guppy.update.onState((s) => window.__states.push(s)); });
    const t0 = Date.now();
    const seen = () => page.evaluate(() => window.__states);
    while (Date.now() - t0 < timeout && !(await until(await seen(), page))) await sleep(250);
    check(await until(await seen(), page), `${name}: expected state not reached in ${timeout} ms (saw ${JSON.stringify(await seen())})`);
    await sleep(extraWait);
    return { states: await seen(), final: await page.evaluate(() => window.guppy.update.get()), local, alive: !app.process().killed };
  } finally {
    try { execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' }); } catch { /* already gone */ }
  }
}
const statuses = (r) => r.states.map((s) => s.status);
const pending = (local) => { const d = path.join(local, 'guppy-updater', 'pending'); return fs.existsSync(d) ? fs.readdirSync(d) : []; };

async function main() {
  check(process.platform === 'win32', 'Windows only');
  check(fs.existsSync(EXE), 'dist/win-unpacked/Guppy.exe missing (npm run dist:dir)');
  const yml = fs.readFileSync(path.join(root, 'dist', 'win-unpacked', 'resources', 'app-update.yml'), 'utf8');
  check(/provider: github/.test(yml) && /updaterCacheDirName: guppy-updater/.test(yml), 'app-update.yml missing or unexpected (dist:dir must write it)');
  console.log('UPDATE (dist:dir writes resources/app-update.yml): OK');
  fs.mkdirSync(work, { recursive: true });
  const pkg = crypto.randomBytes(600 * 1024); // stands for GuppySetup.exe: never executed

  // 1. Higher version: detected, downloaded, sha512 verified, ready.
  let server = await startUpdateServer({ version: NEWER, pkg });
  let r = await scenario('newer', { url: server.url, until: (s) => s.some((x) => x.status === 'ready') });
  check(r.final.status === 'ready' && r.final.version === NEWER, `newer: final state ${JSON.stringify(r.final)}`);
  check(['checking', 'available', 'downloading', 'ready'].every((x) => statuses(r).includes(x)), `newer: states ${statuses(r)}`);
  const files = pending(r.local);
  check(files.includes('GuppySetup.exe') && sha512(fs.readFileSync(path.join(r.local, 'guppy-updater', 'pending', 'GuppySetup.exe'))) === sha512(pkg), `newer: downloaded package missing or different (${files})`);
  check(server.requests.includes('/latest.yml') && server.requests.includes('/GuppySetup.exe') && !server.requests.some((p) => p.endsWith('.blockmap')), `newer: requests ${server.requests}`);
  await server.close();
  console.log(`UPDATE (${current} -> ${NEWER}: detected, downloaded, sha512 verified, ready, not installed): OK`);

  // 2. Forged package: same listed sha512, other bytes.
  const forged = Buffer.from(pkg); forged[1000] ^= 0xff;
  server = await startUpdateServer({ version: NEWER, pkg, served: forged });
  r = await scenario('forged', { url: server.url, until: (s) => s.some((x) => x.status === 'error') });
  check(!statuses(r).includes('ready') && r.final.status === 'error' && /sha512/i.test(r.final.error), `forged: expected a sha512 error, got ${JSON.stringify(r.final)} / ${statuses(r)}`);
  check(!pending(r.local).includes('GuppySetup.exe'), 'forged: the rejected package was kept');
  await server.close();
  console.log('UPDATE (forged package rejected, state error, never ready): OK');

  // 3. Same and lower versions: nothing to update.
  const lower = min > 0 ? `${maj}.${min - 1}.0` : maj > 0 ? `${maj - 1}.0.0` : null;
  for (const [name, version] of [['same', current], ['lower', lower]]) {
    if (!version) continue;
    server = await startUpdateServer({ version, pkg });
    r = await scenario(name, { url: server.url, until: () => server.requests.includes('/latest.yml'), extraWait: 2500 });
    check(!statuses(r).some((x) => ['available', 'downloading', 'ready', 'error'].includes(x)) && r.final.status === 'idle', `${name}: ${JSON.stringify(r.final)} / ${statuses(r)}`);
    check(!server.requests.includes('/GuppySetup.exe'), `${name}: the package was downloaded`);
    await server.close();
  }
  console.log('UPDATE (same or lower version: no update): OK');

  // 4. Unreachable server: error state, the app keeps running.
  server = await startUpdateServer({ version: NEWER, pkg });
  const dead = server.url; await server.close();
  r = await scenario('unreachable', { url: dead, until: (s) => s.some((x) => x.status === 'error') });
  check(r.final.status === 'error' && r.alive, `unreachable: ${JSON.stringify(r.final)}`);
  console.log('UPDATE (unreachable server: error, no crash): OK');

  // 5. autoUpdate=false: not one request.
  server = await startUpdateServer({ version: NEWER, pkg });
  r = await scenario('disabled', { url: server.url, settings: { autoUpdate: false, language: 'en' }, until: (s, page) => page.evaluate(() => window.guppy.update.get()).then((g) => g.status === 'disabled'), extraWait: Number(DELAY) + 3000 });
  check(server.requests.length === 0 && r.final.status === 'disabled', `disabled: requests ${server.requests}, state ${JSON.stringify(r.final)}`);
  await server.close();
  console.log('UPDATE (autoUpdate=false: no request, state disabled): OK');
  await sleep(1500); // the killed processes release their files
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  console.log('UPDATE TEST: OK');
}

main().catch((e) => { console.error('UPDATE TEST FAILED:', e.message); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 100));
