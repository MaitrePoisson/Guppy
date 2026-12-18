const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, execSync } = require('child_process');
const { EXE, ensureBuilt } = require('./tauri-launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function launchRaw({ language = 'en', env = {}, userDataDir } = {}) {
  ensureBuilt();
  const dir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-raw-'));
  if (language) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ language }));
  const port = await freePort();
  const child = spawn(EXE, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`, WEBVIEW2_USER_DATA_FOLDER: path.join(dir, 'webview2'), GUPPY_USER_DATA: dir, ...env }, stdio: 'ignore' });
  const kill = () => { try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch {} };
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(300);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.url.includes('tauri.localhost')); } catch {}
  }
  if (!target) { kill(); throw new Error('ui page not found'); }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  let counter = 0;
  const waiting = new Map();
  socket.onmessage = (message) => { const data = JSON.parse(message.data); if (waiting.has(data.id)) waiting.get(data.id)(data); };
  const evaluate = (expression) => new Promise((resolve, reject) => {
    const id = ++counter;
    waiting.set(id, (data) => (data.error || data.result.exceptionDetails ? reject(new Error(JSON.stringify(data.error || data.result.exceptionDetails.exception))) : resolve(data.result.result.value)));
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  return {
    evaluate,
    port,
    dir,
    invoke: (command, args = {}) => evaluate(`window.__TAURI__.core.invoke(${JSON.stringify(command)}, ${JSON.stringify(args)})`),
    close: async () => { try { socket.close(); } catch {} kill(); await sleep(500); if (!userDataDir) fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

module.exports = { launchRaw };
