// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { launchApp, ROOT } = require('../helpers/launch');

const SETUP = path.join(ROOT, 'dist-tauri', 'GuppySetup.exe');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const guppyKeys = () => Number(spawnSync('powershell', ['-NoProfile', '-Command', "@(Get-ChildItem 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall' | Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -eq 'Guppy' }).Count"], { encoding: 'utf8' }).stdout);
const testCommands = fs.readFileSync(path.join(ROOT, 'src-tauri', 'commands.txt'), 'utf8').split('\n').filter((line) => line.endsWith(' e2e')).map((line) => line.split(' ')[0]);

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(150);
  }
}

function install(dir) {
  const run = spawnSync(SETUP, ['/S', `/D=${dir}`], { windowsVerbatimArguments: true, timeout: 180000 });
  assert.equal(run.status, 0, `installer exit code ${run.status}`);
}

async function uninstall(dir) {
  const un = path.join(dir, 'uninstall.exe');
  if (!fs.existsSync(un)) return;
  spawnSync(un, ['/S'], { windowsVerbatimArguments: true, timeout: 120000 });
  await until(() => guppyKeys() === 0, 'uninstall entry removed', 60000).catch(() => {});
}

test('the installed production binary has no test command and still browses', { timeout: 300000, skip: (!fs.existsSync(SETUP) && 'dist-tauri/GuppySetup.exe missing (npm run installer)') || (guppyKeys() > 0 && 'Guppy is installed on this machine') }, async () => {
  assert.equal(guppyKeys(), 0, 'Guppy is already installed: uninstall it first');
  assert.ok(testCommands.length > 10, 'e2e commands read from commands.txt');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-packaged-'));
  const dir = path.join(tmp, 'Guppy');
  const server = http.createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<title>Packaged page</title><body>hello</body>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let g;
  try {
    install(dir);
    assert.ok(fs.statSync(path.join(dir, 'Guppy.exe')).size < 40 * 1048576, 'the installed Guppy.exe is the Tauri binary');
    g = await launchApp({ exe: path.join(dir, 'Guppy.exe'), userDataDir: path.join(tmp, 'profile'), language: 'en' });
    const invoke = (command, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then((value) => ({ ok: value }), (error) => ({ error: String(error) })), [command, args || {}]);

    assert.equal(g.pages().filter((p) => p.url().includes('tauri.localhost')).length, 1, 'one window');
    const tabs = (await invoke('tabs_list')).ok;
    assert.equal(tabs.length, 1, 'one tab');

    const base = `http://127.0.0.1:${server.address().port}/`;
    assert.equal((await invoke('nav_go', { id: tabs[0].id, input: base })).error, undefined);
    const page = await until(() => g.pages().find((p) => p.url().startsWith(base)), 'the tab shows the local page');
    assert.equal(await page.title(), 'Packaged page');

    assert.equal((await invoke('nav_go', { id: tabs[0].id, input: 'guppy://settings' })).error, undefined);
    await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'guppy://settings opens');
    assert.equal((await invoke('settings_get')).ok.language, 'en');

    for (const command of testCommands) {
      const answer = await invoke(command);
      assert.ok(answer.error && !('ok' in answer), `${command} must not be reachable in production, got ${JSON.stringify(answer).slice(0, 120)}`);
    }
    await g.screenshot('tauri-packaged');

    const exe = path.join(dir, 'Guppy.exe');
    const windowState = (action) => spawnSync('powershell', ['-NoProfile', '-File', path.join(ROOT, 'tests', 'helpers', 'window-state.ps1'), String(g.pid), action], { encoding: 'utf8' }).stdout.trim();
    const processes = () => Number(spawnSync('powershell', ['-NoProfile', '-Command', `@(Get-Process guppy -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' }).Count`], { encoding: 'utf8' }).stdout);
    assert.match(windowState('minimize'), /ICONIC 1/, 'the window is minimized before the second launch');
    const second = spawnSync(exe, [], { env: { ...process.env, GUPPY_USER_DATA: path.join(tmp, 'profile') }, timeout: 60000 });
    assert.equal(second.status, 0, 'the second launch exits at once');
    await until(() => /ICONIC 0/.test(windowState('state')), 'the existing window is restored to the screen', 20000);
    assert.equal(processes(), 1, 'no second instance is running');
    assert.equal(g.pages().filter((p) => p.url().includes('tauri.localhost')).length, 1, 'still one window');
  } finally {
    if (g) await g.close().catch(() => {});
    await uninstall(dir);
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
