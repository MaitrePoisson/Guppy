// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { chromium } = require('playwright-core');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execSync } = require('child_process');
const { build: buildUi } = require('../../tools/build-ui.js');

const ROOT = path.join(__dirname, '..', '..');
const EXE = path.join(ROOT, 'src-tauri', 'target', 'debug', 'guppy.exe');
const SHOTS_DIR = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'guppy-shots');
const UI_URL_PART = 'tauri.localhost';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let built = false;
function ensureBuilt() {
  if (built || process.env.GUPPY_E2E_PREBUILT === '1') return;
  buildUi();
  let result;
  for (let attempt = 0; attempt < 3; attempt++) {
    result = spawnSync('cargo', ['build', '--manifest-path', path.join(ROOT, 'src-tauri', 'Cargo.toml'), '--features', 'e2e', '--quiet'], { cwd: ROOT, stdio: 'inherit', timeout: 840000, env: { ...process.env, TAURI_CONFIG: JSON.stringify({ plugins: { updater: { dangerousInsecureTransportProtocol: true } } }) } });
    if (result.status === 0 && fs.existsSync(EXE)) break;
    spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 4000)']);
  }
  if (result.status !== 0 || !fs.existsSync(EXE)) throw new Error('cargo build --features e2e failed');
  built = true;
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function freePort() {
  const server = await listen(0);
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const check = await listen(port).catch(() => null);
  if (!check) throw new Error(`port ${port} is not free`);
  await new Promise((resolve) => check.close(resolve));
  return port;
}

async function waitReleased(dir, timeout = 20000) {
  if (!fs.existsSync(dir)) return;
  const probe = `${dir}.probe`;
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      fs.renameSync(dir, probe);
      fs.renameSync(probe, dir);
      return;
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`WebView2 folder still locked: ${dir} (${error.code})`);
      await sleep(250);
    }
  }
}

function allPages(browser) {
  return browser.contexts().flatMap((context) => context.pages());
}

async function connect(port, child, timeout) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`guppy.exe exited early (code ${child.exitCode})`);
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 3000 });
    } catch (error) {
      last = error;
      await sleep(300);
    }
  }
  throw new Error(`CDP port ${port} unreachable after ${timeout} ms (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS ignored or overwritten?): ${last && last.message}`);
}

async function until(fn, timeout, message) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(message);
    await sleep(150);
  }
}

async function launchApp({ userDataDir, language, locale, env: extraEnv, log, timeout = 30000, exe = EXE, args = [] } = {}) {
  const production = exe !== EXE;
  if (!production) ensureBuilt();
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-tauri-'));
  fs.mkdirSync(dir, { recursive: true });
  if (language !== null) {
    const file = path.join(dir, 'settings.json');
    let stored = {};
    try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
    if (language !== undefined || stored.language === undefined) fs.writeFileSync(file, JSON.stringify({ ...stored, language: language ?? 'en' }));
  }
  const webviewDir = path.join(dir, 'webview2');
  await waitReleased(webviewDir);
  const port = await freePort();
  const env = {
    ...process.env,
    ...(locale ? { GUPPY_LOCALE: locale } : {}),
    GUPPY_SINGLE_INSTANCE: 'off',
    ...extraEnv,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --use-fake-device-for-media-stream`,
    WEBVIEW2_USER_DATA_FOLDER: webviewDir,
    GUPPY_USER_DATA: dir,
  };
  const logFd = log ? fs.openSync(log, 'a') : null;
  const child = spawn(exe, args, { env, stdio: logFd === null ? 'ignore' : ['ignore', logFd, logFd], windowsHide: false });
  if (logFd !== null) fs.closeSync(logFd);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  let browser;
  const kill = () => { try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {} };
  try {
    browser = await connect(port, child, timeout);
    const ui = await until(() => allPages(browser).find((p) => p.url().includes(UI_URL_PART)), timeout, 'ui page not found');
    await until(() => production ? allPages(browser).find((p) => p.url().includes('guppy.localhost')) : ui.evaluate(async () => {
      const active = (await window.guppy.tabs.list()).find((t) => t.active);
      if (!active) return true;
      return (await window.__TAURI__.core.invoke('test_state')).webviews.some((w) => w.label === `tab-${active.id}`);
    }).catch(() => false), timeout, 'the first tab has no webview');
    const api = {
      dir,
      port,
      pid: child.pid,
      browser,
      ui,
      pages: () => allPages(browser),
      page: (urlPart, wait = 10000) => until(() => allPages(browser).find((p) => p.url().includes(urlPart)), wait, `no page matching ${urlPart}`),
      async screenshot(name, page = ui) {
        fs.mkdirSync(SHOTS_DIR, { recursive: true });
        const file = path.join(SHOTS_DIR, `${name}.png`);
        await page.screenshot({ path: file });
        return file;
      },
      async close() {
        if (!production) await Promise.race([ui.evaluate(() => window.__TAURI__.core.invoke('test_quit')).catch(() => {}), sleep(4000)]);
        const stopped = production ? false : await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]);
        if (!stopped) kill();
        await browser.close().catch(() => {});
        await exited;
        await waitReleased(webviewDir);
        if (!userDataDir) fs.rmSync(dir, { recursive: true, force: true });
      },
    };
    return api;
  } catch (error) {
    kill();
    if (browser) await browser.close().catch(() => {});
    throw error;
  }
}

module.exports = { launchApp, ensureBuilt, ROOT, SHOTS_DIR, EXE };
