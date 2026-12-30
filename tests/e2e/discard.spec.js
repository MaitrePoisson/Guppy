// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const path = require('path');
const { execFileSync } = require('child_process');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

async function serve() {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    const name = request.url.slice(1);
    response.end(`<title>Page ${name}</title><h1>${name}</h1><script>window.heavy = new Array(300000).fill('x'.repeat(40)).map((s, i) => s + i);</script>`);
  });
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  server.unref();
  return server.address().port;
}

function webviewProcesses(dir) {
  const script = "$p = Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:GUPPY_DIR) }; "
    + "[pscustomobject]@{ count = @($p).Count; workingSet = [int64](($p | Measure-Object WorkingSetSize -Sum).Sum); privateBytes = [int64](($p | Measure-Object PrivatePageCount -Sum).Sum) } | ConvertTo-Json -Compress";
  const out = execFileSync('powershell', ['-NoProfile', '-Command', script], { env: { ...process.env, GUPPY_DIR: path.join(dir, 'webview2') }, encoding: 'utf8' });
  return JSON.parse(out);
}

const mb = (n) => Math.round(n / 1048576);

test('inactive tabs sleep and wake up on the same page with the same title, the active one never sleeps, 0 means never', { timeout: 180000 }, async () => {
  const port = await serve();
  const g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const byUrl = async (url) => (await tabs()).find((t) => t.url === url);
    const urlOf = (name) => `http://127.0.0.1:${port}/${name}`;
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    const first = (await tabs())[0].id;
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [first, urlOf('a')]);
    await until(async () => (await byUrl(urlOf('a')))?.title === 'Page a', 'page a');
    for (const name of ['b', 'c']) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), urlOf(name));
      await until(async () => (await byUrl(urlOf(name)))?.title === `Page ${name}`, `page ${name}`);
    }
    await until(async () => (await tabs()).filter((t) => t.discarded).length === 2, 'two tabs asleep');
    const list = await tabs();
    assert.deepEqual(list.map((t) => t.discarded), [true, true, false]);
    assert.deepEqual(list.map((t) => t.url), [urlOf('a'), urlOf('b'), urlOf('c')]);
    assert.deepEqual(list.map((t) => t.title), ['Page a', 'Page b', 'Page c']);
    assert.equal(g.pages().filter((p) => /127\.0\.0\.1/.test(p.url())).length, 1);
    assert.ok(g.pages().some((p) => p.url() === urlOf('c')));
    assert.ok(!g.pages().some((p) => p.url() === urlOf('a') || p.url() === urlOf('b')));
    await sleep(3500);
    assert.equal((await byUrl(urlOf('c'))).discarded, false);
    await g.screenshot('tauri-m90-asleep');

    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), list[1].id);
    await until(async () => { const t = await byUrl(urlOf('b')); return t && !t.discarded && t.active && t.title === 'Page b'; }, 'tab b awake');
    assert.ok(g.pages().some((p) => p.url() === urlOf('b')));
    assert.equal(await (await g.page(urlOf('b'))).evaluate(() => document.querySelector('h1').textContent), 'b');

    await g.ui.evaluate(() => window.guppy.settings.set({ discardAfterMinutes: 0 }));
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), list[2].id);
    await sleep(4500);
    assert.deepEqual((await tabs()).map((t) => t.discarded), [true, false, false]);

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await g.page('guppy.localhost/settings');
    await until(async () => (await page.inputValue('#discard')) === '0', 'field shows 0');
    await page.fill('#discard', '7');
    await page.dispatchEvent('#discard', 'change');
    await until(async () => (await g.ui.evaluate(() => window.guppy.settings.get())).discardAfterMinutes === 7, 'field saved');
    await page.fill('#discard', '5000');
    await page.dispatchEvent('#discard', 'change');
    await until(async () => (await page.inputValue('#discard')) === '7', 'refused value reset');
  } finally {
    await g.close();
  }
});

test('closing the active tab wakes the sleeping neighbour that becomes active', { timeout: 120000 }, async () => {
  const port = await serve();
  const g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const urlOf = (name) => `http://127.0.0.1:${port}/${name}`;
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    assert.deepEqual(await g.ui.evaluate(() => window.guppy.update.get()), { status: 'disabled' });
    assert.deepEqual(await g.ui.evaluate(() => window.guppy.update.check()), { status: 'disabled' });
    assert.equal(await g.ui.evaluate(() => window.guppy.update.install()), false);
    assert.equal(await g.ui.evaluate(() => window.guppy.windowId()), 1);
    const first = (await tabs())[0].id;
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [first, urlOf('a')]);
    for (const name of ['b', 'c']) {
      await until(async () => (await tabs()).some((t) => t.title === `Page ${name === 'b' ? 'a' : 'b'}`), 'previous page loaded');
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), urlOf(name));
    }
    await until(async () => (await tabs()).filter((t) => t.discarded).length === 2, 'two tabs asleep');
    const list = await tabs();
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), list[2].id);
    await until(async () => { const t = (await tabs()).find((x) => x.id === list[1].id); return t && t.active && !t.discarded && t.title === 'Page b'; }, 'neighbour awake and active');
    const page = await g.page(urlOf('b'));
    assert.equal(await page.evaluate(() => document.querySelector('h1').textContent), 'b');
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [list[1].id, urlOf('d')]);
    await until(async () => (await tabs()).find((t) => t.id === list[1].id)?.title === 'Page d', 'omnibox works on the woken tab');
  } finally {
    await g.close();
  }
});

test('memory: five loaded tabs, then asleep (processes and memory of the WebView2 family before and after)', { timeout: 180000 }, async () => {
  const port = await serve();
  const g = await launchApp({ language: 'en', env: { GUPPY_DISCARD_MS: '1500' } });
  try {
    await g.ui.evaluate(() => window.guppy.settings.set({ discardAfterMinutes: 0 }));
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const hosts = ['127.0.0.1', 'localhost', 't1.localhost', 't2.localhost', 't3.localhost'];
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    for (const [i, host] of hosts.entries()) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://${host}:${port}/m${i}`);
      await until(async () => (await tabs()).some((t) => t.title === `Page m${i}` && !t.loading), `page m${i}`);
    }
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await tabs())[0].id);
    await sleep(2500);
    const before = webviewProcesses(g.dir);
    await g.ui.evaluate(() => window.guppy.settings.set({ discardAfterMinutes: 30 }));
    await until(async () => (await tabs()).filter((t) => t.discarded).length === 5, 'five tabs asleep', 30000);
    await sleep(5000);
    const after = webviewProcesses(g.dir);
    console.log(`MEASURE before: ${before.count} processes, working set ${mb(before.workingSet)} MB, private ${mb(before.privateBytes)} MB`);
    console.log(`MEASURE after: ${after.count} processes, working set ${mb(after.workingSet)} MB, private ${mb(after.privateBytes)} MB`);
    assert.ok(after.workingSet < before.workingSet, 'memory of the process family must drop');
    assert.ok(after.count <= before.count);
  } finally {
    await g.close();
  }
});

test('over the memory limit the other tabs sleep, except the sites kept awake from the tab menu', { timeout: 180000 }, async () => {
  const port = await serve();
  const g = await launchApp({ language: 'en', env: { GUPPY_MEMORY_LIMIT_MB: '1', GUPPY_MEMORY_GRACE_MS: '4000' } });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const kept = `http://localhost:${port}/kept`;
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await tabs())[0].id, kept]);
    await until(async () => (await tabs())[0].title === 'Page kept', 'kept page');
    const id = (await tabs())[0].id;
    await g.ui.evaluate((i) => window.guppy.tabs.menu(i, 40, 20), id);
    await until(async () => (await invoke('test_context_menu'))?.entries, 'tab menu');
    await invoke('test_context_pick', { id: 'tab.keepAwake' });
    await until(async () => (await g.ui.evaluate(() => window.guppy.settings.get())).neverSleep?.join() === 'localhost', 'site kept');
    for (const name of ['b', 'c', 'd']) {
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${port}/${name}`);
      await until(async () => (await tabs()).some((t) => t.title === `Page ${name}`), `page ${name}`);
    }
    await until(async () => (await tabs()).filter((t) => t.discarded).length === 2, 'two tabs asleep', 40000);
    await sleep(6000);
    assert.deepEqual((await tabs()).map((t) => [t.title, t.discarded]), [['Page kept', false], ['Page b', true], ['Page c', true], ['Page d', false]]);
  } finally {
    await g.close();
  }
});
