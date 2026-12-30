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

const ZIP = path.join(ROOT, 'deliverable', 'Guppy-win-x64.zip');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(150);
  }
}

test('the portable zip holds a production Guppy.exe that runs from any folder', { timeout: 300000, skip: !fs.existsSync(ZIP) && 'deliverable/Guppy-win-x64.zip missing (npm run deliver)' }, async () => {
  assert.ok(fs.statSync(ZIP).size < 15 * 1048576, 'the zip is under 15 MB');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-portable-'));
  const dir = path.join(tmp, 'Guppy');
  const unzip = spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${ZIP}' -DestinationPath '${dir}'`], { encoding: 'utf8' });
  assert.equal(unzip.status, 0, unzip.stderr);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['CREDITS.md', 'Guppy.exe', 'LICENSE', 'LICENSE.fr', 'README.txt', 'licenses']);
  assert.ok(fs.statSync(path.join(dir, 'Guppy.exe')).size < 40 * 1048576, 'Guppy.exe is the Tauri binary');
  assert.match(fs.readFileSync(path.join(dir, 'README.txt'), 'utf8'), /WebView2/);

  const server = http.createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<title>Portable page</title><body>hello</body>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let g;
  try {
    g = await launchApp({ exe: path.join(dir, 'Guppy.exe'), userDataDir: path.join(tmp, 'profile'), language: 'en' });
    const invoke = (command, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then((value) => ({ ok: value }), (error) => ({ error: String(error) })), [command, args || {}]);
    assert.equal(g.pages().filter((p) => p.url().includes('tauri.localhost')).length, 1, 'one window');
    const tabs = (await invoke('tabs_list')).ok;
    assert.equal(tabs.length, 1, 'one tab');
    const base = `http://127.0.0.1:${server.address().port}/`;
    assert.equal((await invoke('nav_go', { id: tabs[0].id, input: base })).error, undefined);
    const page = await until(() => g.pages().find((p) => p.url().startsWith(base)), 'the tab shows the local page');
    assert.equal(await page.title(), 'Portable page');
    assert.ok((await invoke('test_state')).error, 'test commands are not reachable in the portable build');
  } finally {
    if (g) await g.close().catch(() => {});
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
