// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { EXE } = require('../helpers/launch');

const TOOLS = process.env.TOOLS || path.join(process.env.LOCALAPPDATA || '', 'Athanor', 'tools');
const DRIVER = path.join(TOOLS, 'bin', 'tauri-driver.exe');
const EDGE_DRIVER = path.join(TOOLS, 'bin', 'msedgedriver.exe');
const PORT = 4444;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(method, route, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${route}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const json = await response.json();
  if (!response.ok) throw new Error(`${method} ${route}: ${JSON.stringify(json)}`);
  return json.value;
}

test('tauri-driver opens the application and reads the interface', { skip: !fs.existsSync(DRIVER) || !fs.existsSync(EDGE_DRIVER) || !fs.existsSync(EXE) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-driver-'));
  const driver = spawn(DRIVER, ['--port', String(PORT), '--native-port', '4445', '--native-driver', EDGE_DRIVER], { env: { ...process.env, GUPPY_USER_DATA: dir, GUPPY_SINGLE_INSTANCE: 'off', WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'webview2') }, stdio: 'ignore' });
  let session;
  try {
    for (let i = 0; i < 40; i++) {
      try { await call('GET', '/status'); break; } catch { await sleep(250); }
    }
    const created = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'wry', 'tauri:options': { application: EXE } } } });
    session = created.sessionId;
    let handles = [];
    for (let i = 0; i < 40 && !handles.length; i++) {
      handles = await call('GET', `/session/${session}/window/handles`).catch(() => []);
      if (!handles.length) await sleep(250);
    }
    assert.ok(handles.length > 0, 'at least one window handle');
    let count = 0;
    for (let i = 0; i < 40 && !count; i++) {
      for (const handle of handles) {
        await call('POST', `/session/${session}/window`, { handle }).catch(() => {});
        count = await call('POST', `/session/${session}/execute/sync`, { script: 'return location.hostname === "tauri.localhost" ? document.querySelectorAll("button").length : 0', args: [] }).catch(() => 0);
        if (count) break;
      }
      if (!count) {
        await sleep(250);
        handles = await call('GET', `/session/${session}/window/handles`).catch(() => handles);
      }
    }
    assert.ok(count > 0, 'the interface has buttons');
  } finally {
    if (session) await call('DELETE', `/session/${session}`).catch(() => {});
    try { execSync(`taskkill /PID ${driver.pid} /T /F`, { stdio: 'ignore' }); } catch {}
    await sleep(1500);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
