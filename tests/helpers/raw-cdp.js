// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { EXE, ensureBuilt } = require('./launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function attach(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  let counter = 0;
  const waiting = new Map();
  socket.onmessage = (message) => { const data = JSON.parse(message.data); if (waiting.has(data.id)) waiting.get(data.id)(data); };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter;
    waiting.set(id, (data) => (data.error ? reject(new Error(JSON.stringify(data.error))) : resolve(data.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    let result;
    for (let attempt = 0; ; attempt++) {
      try { result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); break; } catch (error) {
        if (attempt >= 4 || !/Execution context was destroyed|Cannot find context/.test(error.message)) throw error;
        await sleep(300);
      }
    }
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails.exception));
    return result.result.value;
  };
  return { socket, send, evaluate };
}

async function launchRaw({ language = 'en', env = {}, userDataDir } = {}) {
  ensureBuilt();
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-raw-'));
  if (language) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ language }));
  const port = await freePort();
  const child = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --use-fake-device-for-media-stream`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'webview2'), GUPPY_USER_DATA: dir, GUPPY_SINGLE_INSTANCE: 'off', ...env }, stdio: 'ignore' });
  const kill = () => { try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {} };
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(300);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.url.includes('tauri.localhost')); } catch {}
  }
  if (!target) { kill(); throw new Error('ui page not found'); }
  const main = await attach(target);
  const { evaluate } = main;
  for (let i = 0; i < 100; i++) {
    if (await main.evaluate('typeof window.guppy === "object" && typeof window.__TAURI__ === "object"').catch(() => false)) break;
    await sleep(150);
  }
  const sockets = [main.socket];
  const page = async (part, timeout = 15000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const found = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page' && t.url.includes(part));
      if (found) {
        const attached = await attach(found);
        sockets.push(attached.socket);
        return attached;
      }
      if (Date.now() > deadline) throw new Error(`no page ${part}`);
      await sleep(200);
    }
  };
  return {
    evaluate,
    page,
    port,
    dir,
    invoke: (command, args = {}) => evaluate(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`),
    close: async () => { for (const socket of sockets) try { socket.close(); } catch {} kill(); await sleep(500); if (!userDataDir) fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

module.exports = { launchRaw, attach };
