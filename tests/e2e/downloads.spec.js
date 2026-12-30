// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');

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

async function clickLink(g, url) {
  const target = (await (await fetch(`http://127.0.0.1:${g.port}/json`)).json()).find((p) => p.url === url);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "document.getElementById('dl').click()", userGesture: true } }));
  await sleep(300);
  socket.close();
}

const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function setup(g) {
  const list = () => g.invoke('test_downloads').catch(() => []);
  const act = (id, action) => g.invoke('test_download_act', { id, action });
  const tabs = () => g.evaluate('window.guppy.tabs.list()').catch(() => []);
  const go = (id, url) => g.evaluate(`window.guppy.tabs.navigate(${id}, ${JSON.stringify(url)})`);
  const targets = async () => (await fetch(`http://127.0.0.1:${g.port}/json`)).json();
  const named = async (name) => (await list()).find((e) => e.name === name);
  return { list, act, tabs, go, targets, named };
}

test('a download saves without a dialog under a unique name, pauses, resumes, cancels, and the tab stays where it was', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 20, interval: 200 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  fs.writeFileSync(path.join(folder, 'slow.bin'), 'already here');
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const t = setup(g);
  try {
    await until(async () => (await t.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const [tab] = await t.tabs();
    await t.go(tab.id, `${srv.url}/slow.bin`);
    const first = await until(() => t.named('slow (1).bin'), 'the download is listed under a unique name');
    assert.equal(first.state, 'progressing');
    assert.equal(first.totalBytes, srv.size);
    assert.equal(first.savePath, path.join(folder, 'slow (1).bin'));
    assert.equal(fs.readFileSync(path.join(folder, 'slow.bin'), 'utf8'), 'already here', 'an existing file is never overwritten');
    await until(async () => (await t.named('slow (1).bin')).receivedBytes > 0, 'progress');

    assert.equal(await t.act(first.id, 'pause'), true);
    assert.equal((await t.named('slow (1).bin')).state, 'paused');
    await sleep(700);
    const frozen = (await t.named('slow (1).bin')).receivedBytes;
    await sleep(1000);
    assert.equal((await t.named('slow (1).bin')).receivedBytes, frozen, 'no progress while paused');
    assert.equal(await t.act(first.id, 'resume'), true);
    const done = await until(async () => { const e = await t.named('slow (1).bin'); return e.state === 'completed' && e; }, 'completion', 40000);
    assert.equal(done.receivedBytes, srv.size);
    assert.ok(done.endedAt >= done.startedAt);
    assert.equal(sha(path.join(folder, 'slow (1).bin')), srv.hash, 'the file is intact after pause and resume');
    const stored = JSON.parse(fs.readFileSync(path.join(g.dir, 'downloads.json'), 'utf8'));
    assert.equal(stored.find((e) => e.id === first.id).state, 'completed');

    await t.go(tab.id, `${srv.url}/other.bin`);
    const second = await until(() => t.named('other.bin'), 'second download');
    await until(async () => (await t.named('other.bin')).receivedBytes > 0, 'second progress');
    assert.equal(await t.act(second.id, 'cancel'), true);
    assert.equal((await t.named('other.bin')).state, 'cancelled');
    assert.equal(await t.act(second.id, 'resume'), false, 'a cancelled download cannot be resumed');
    await sleep(600);
    assert.equal(fs.existsSync(path.join(folder, 'other.bin')) && fs.statSync(path.join(folder, 'other.bin')).size === srv.size, false, 'no complete file after cancel');

    const after = await t.tabs();
    assert.equal(after.length, 1, 'no extra tab');
    assert.equal(after[0].url, 'guppy://home', 'the tab keeps its page');
    assert.equal(after[0].loading, false);
    assert.equal((await t.targets()).some((p) => /error/.test(p.url)), false, 'no error page');
    assert.equal(await t.act('no-such-id', 'pause'), false);
  } finally {
    await g.close();
    srv.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('a link opened in a new tab that turns out to be a download leaves no empty tab behind', { timeout: 180000 }, async () => {
  const srv = await startSlowServer({ size: 512 * 1024, chunks: 10, interval: 150 });
  const web = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Links</title><a id="dl" target="_blank" href="${srv.url}/slow.bin">download</a>`);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const t = setup(g);
  try {
    await until(async () => (await t.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const [tab] = await t.tabs();
    const page = `http://127.0.0.1:${web.address().port}/`;
    await t.go(tab.id, page);
    await until(async () => (await t.tabs())[0].title === 'Links', 'links page');
    await clickLink(g, page);
    const entry = await until(() => t.named('slow.bin'), 'the download starts');
    await until(async () => (await t.tabs()).length === 1, 'the empty tab is gone');
    const done = await until(async () => { const e = await t.named('slow.bin'); return e.state === 'completed' && e; }, 'completion', 40000);
    assert.equal(done.id, entry.id);
    assert.equal(sha(path.join(folder, 'slow.bin')), srv.hash, 'the download finished although its tab was retired');
    const [kept] = await t.tabs();
    assert.equal(kept.id, tab.id);
    assert.equal(kept.title, 'Links');
    await until(async () => !(await t.targets()).some((p) => p.url.includes('/slow.bin')), 'the hidden webview is closed');
  } finally {
    await g.close();
    srv.close();
    web.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('a page opened right after a download is not shown the failure of that download', { timeout: 180000 }, async () => {
  const srv = await startSlowServer({ size: 64 * 1024, chunks: 4, interval: 50 });
  const web = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Word ${request.url.slice(1)}</title><p>text</p>`);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${web.address().port}`;
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const t = setup(g);
  try {
    await until(async () => (await t.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const [tab] = await t.tabs();
    const shown = async () => (await t.tabs())[0];
    for (let n = 1; n <= 8; n++) {
      await g.evaluate(`window.guppy.tabs.navigate(${tab.id}, ${JSON.stringify(`${srv.url}/fast.txt`)}).then(() => new Promise((done) => { const wait = async () => ((await window.__TAURI__.core.invoke('test_downloads')).filter((d) => d.state === 'completed').length >= ${n} ? done() : setTimeout(wait, 5)); wait(); })).then(() => window.guppy.tabs.navigate(${tab.id}, ${JSON.stringify(`${base}/p${n}`)}))`);
      await sleep(800);
      await until(async () => !(await shown()).loading, `page ${n} settled`);
      assert.deepEqual([(await shown()).title, (await shown()).error], [`Word p${n}`, false], `page ${n}`);
    }
  } finally {
    await g.close();
    srv.close();
    web.closeAllConnections();
    web.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('a tab that is downloading is not put to sleep, and an interrupted run is restored as interrupted', { timeout: 240000 }, async () => {
  const srv = await startSlowServer({ size: 1024 * 1024, chunks: 20, interval: 400 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-tauri-'));
  fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'en', discardAfterMinutes: 1 }));
  let g = await launchRaw({ userDataDir: profile, language: null, env: { GUPPY_DOWNLOADS_DIR: folder, GUPPY_DISCARD_MS: '1200' } });
  let t = setup(g);
  try {
    await until(async () => (await t.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const [tab] = await t.tabs();
    await t.go(tab.id, `${srv.url}/slow.bin`);
    await until(() => t.named('slow.bin'), 'download started');
    await g.evaluate('window.guppy.tabs.create()');
    await g.evaluate('window.guppy.tabs.create()');
    await until(async () => (await t.tabs()).filter((x) => x.discarded).length >= 1, 'an idle tab sleeps');
    const list = await t.tabs();
    assert.equal(list[0].discarded, false, 'the downloading tab stays awake');
    assert.equal(list.filter((x) => x.discarded).length, 1, 'the other idle tab sleeps');
    await until(async () => (await t.named('slow.bin')).receivedBytes > 0, 'progress is written');
    await sleep(700);
    const onDisk = () => JSON.parse(fs.readFileSync(path.join(profile, 'downloads.json'), 'utf8'));
    assert.equal(onDisk()[0].state, 'progressing');
    await g.close();
    g = null;
    assert.equal(onDisk()[0].state, 'progressing', 'the file still says running when the app is gone');

    g = await launchRaw({ userDataDir: profile, language: null, env: { GUPPY_DOWNLOADS_DIR: folder } });
    t = setup(g);
    await until(async () => (await t.list()).length === 1, 'the list survives the relaunch');
    const restored = (await t.list())[0];
    assert.equal(restored.state, 'interrupted');
    assert.equal(restored.name, 'slow.bin');
    assert.ok(restored.endedAt);
    assert.equal(onDisk()[0].state, 'interrupted');
    assert.equal(await t.act(restored.id, 'resume'), false, 'a download of a previous run cannot be resumed');
  } finally {
    if (g) await g.close();
    srv.close();
    fs.rmSync(folder, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

const { SHOTS_DIR } = require('../helpers/launch');

const NAMES = "[...document.querySelectorAll('li.dl')].map((li) => li.querySelector('.open > span').textContent + ': ' + li.querySelector('.status').textContent)";

function pageTools(g) {
  const tabs = () => g.evaluate('window.guppy.tabs.list()').catch(() => []);
  const start = (url) => g.evaluate(`window.guppy.tabs.create(${JSON.stringify(url)})`);
  const showPage = () => g.evaluate("window.guppy.tabs.list().then((list) => window.guppy.tabs.activate(list.find((t) => t.url === 'guppy://downloads').id))");
  const openPage = async () => {
    assert.equal(await g.invoke('test_shortcut', { chord: 'ctrl+j' }), true);
    await until(async () => (await tabs()).find((t) => t.active)?.url === 'guppy://downloads', 'Ctrl+J opens the page');
    const page = await g.page('guppy.localhost/downloads');
    await until(() => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'page translated');
    const row = (name) => `[...document.querySelectorAll('li.dl')].find((li) => li.querySelector('.open > span').textContent === ${JSON.stringify(name)})`;
    const text = (name, selector) => page.evaluate(`${row(name)}?.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
    return {
      page,
      row,
      text,
      status: (name) => text(name, '.status'),
      click: (name, act) => page.evaluate(`${row(name)}.querySelector('[data-act=${act}]').click()`),
      buttons: (name) => page.evaluate(`[...${row(name)}.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent + (b.disabled ? '!' : ''))`),
      key: async (code, key, windowsVirtualKeyCode, text) => {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode, text });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode });
      },
    };
  };
  return { tabs, start, showPage, openPage };
}

test('the downloads page: Ctrl+J, live progress, keyboard, pause, resume, cancel, remove, missing file, persistence', { timeout: 300000 }, async () => {
  const srv = await startSlowServer();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dlp-'));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-tauri-'));
  const env = { GUPPY_DOWNLOADS_DIR: folder };
  let g = await launchRaw({ userDataDir: profile, language: 'en', env });
  try {
    let p = pageTools(g);
    await until(async () => (await p.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    let d = await p.openPage();
    await until(() => d.page.evaluate("!document.getElementById('empty').hidden && document.querySelectorAll('li.dl').length === 0"), 'empty state');
    assert.equal(await d.page.evaluate("document.getElementById('empty').textContent"), 'No downloads.');

    await p.start(`${srv.url}/slow.bin`);
    await p.showPage();
    await until(async () => Number(await d.page.evaluate(`${d.row('slow.bin')}?.querySelector('[role=progressbar]').getAttribute('aria-valuenow') ?? 0`)) > 0, 'progress bar moves');
    assert.match(await d.status('slow.bin'), /^In progress · \d+%$/);
    assert.match(await d.text('slow.bin', '.open > small:not(.status)'), /^127\.0\.0\.1 · .+ \/ 2 MB · /);
    assert.equal(await d.page.evaluate(`${d.row('slow.bin')}.querySelector('[data-act=toggle]').textContent`), 'Pause');
    assert.equal(await d.page.evaluate(`${d.row('slow.bin')}.querySelector('[data-act=open]').hidden`), true);
    const running = (await g.invoke('test_downloads')).find((e) => e.name === 'slow.bin');
    const call = (code) => d.page.evaluate(`window.guppyInternal.downloads.${code}`);
    assert.equal(await call(`open(${JSON.stringify(running.id)})`), false, 'a running download is not opened');
    assert.equal(await call(`showInFolder(${JSON.stringify(running.id)})`), false);
    assert.equal(await call(`remove(${JSON.stringify(running.id)})`), false, 'a running download is cancelled before it is removed');
    assert.equal(await call("showInFolder('../x')"), false);
    await assert.rejects(call('remove(5)'));
    await assert.rejects(call('pause({ id: 1 })'));
    await d.page.evaluate(`${d.row('slow.bin')}.querySelector('[data-act=toggle]').focus()`);
    await d.key('Enter', 'Enter', 13, '\r');
    await until(async () => /^Paused/.test(await d.status('slow.bin')), 'paused with the keyboard');
    assert.equal(await d.page.evaluate("document.activeElement.dataset.act + ':' + document.activeElement.textContent"), 'toggle:Resume', 'focus kept across the live refresh');
    await d.click('slow.bin', 'toggle');
    await until(async () => /^Completed/.test((await d.status('slow.bin')) ?? ''), 'completed', 40000);
    assert.equal(await d.status('slow.bin'), 'Completed · 100%');
    assert.match(await d.text('slow.bin', '.open > small:not(.status)'), /^127\.0\.0\.1 · 2 MB · /);
    assert.equal(await d.page.evaluate(`${d.row('slow.bin')}.querySelector('[role=progressbar]').getAttribute('aria-valuenow')`), '100');
    assert.deepEqual(await d.buttons('slow.bin'), ['Open file', 'Show in folder', 'Remove from list']);
    assert.equal(sha(path.join(folder, 'slow.bin')), srv.hash);

    await p.start(`${srv.url}/fast.txt`);
    await until(async () => /^Completed/.test((await d.status('fast.txt')) ?? ''), 'fast.txt');
    await p.start(`${srv.url}/slow.bin`);
    await until(async () => /^In progress · [1-9]\d*%/.test((await d.status('slow (1).bin')) ?? ''), 'second download');
    assert.deepEqual(await d.buttons('slow (1).bin'), ['Pause', 'Cancel']);
    await d.click('slow (1).bin', 'cancel');
    await until(async () => /^Cancelled/.test((await d.status('slow (1).bin')) ?? ''), 'cancelled');
    assert.deepEqual(await d.buttons('slow (1).bin'), ['Remove from list']);
    await p.start(`${srv.url}/other.bin`);
    await until(async () => /^In progress · [1-9]\d*%/.test((await d.status('other.bin')) ?? ''), 'third download');
    await d.click('other.bin', 'toggle');
    await until(async () => /^Paused/.test((await d.status('other.bin')) ?? ''), 'paused with a click');
    await p.showPage();
    await sleep(600);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'tauri-m99-downloads.png'), Buffer.from((await d.page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    await d.click('slow (1).bin', 'remove');
    await until(async () => (await d.page.evaluate(`${d.row('slow (1).bin')} ? 1 : 0`)) === 0, 'row removed');
    assert.ok(fs.existsSync(path.join(folder, 'slow.bin')), 'the file is kept');
    fs.rmSync(path.join(folder, 'fast.txt'));
    await d.page.evaluate("window.dispatchEvent(new Event('focus'))");
    await until(async () => /File missing/.test((await d.status('fast.txt')) ?? ''), 'file missing');
    assert.equal(await d.page.evaluate(`${d.row('fast.txt')}.querySelector('[data-act=open]').disabled`), true);
    assert.equal(await d.page.evaluate(`${d.row('fast.txt')}.querySelector('[data-act=remove]').disabled`), false);
    assert.equal(await d.page.evaluate(`${d.row('slow.bin')}.querySelector('[data-act=open]').disabled`), false);
    const stored = () => JSON.parse(fs.readFileSync(path.join(profile, 'downloads.json'), 'utf8')).map((e) => e.name);
    await until(() => stored().length === 3, 'removal written');
    assert.deepEqual(stored(), ['other.bin', 'fast.txt', 'slow.bin']);

    await g.close();
    g = await launchRaw({ userDataDir: profile, language: null, env });
    p = pageTools(g);
    await until(async () => (await p.tabs()).find((x) => x.active)?.title === 'Home', 'home again');
    assert.equal((await p.tabs()).some((t) => t.url === 'guppy://downloads'), false, 'the page is not in the restored session');
    d = await p.openPage();
    await until(() => d.page.evaluate("document.querySelectorAll('li.dl').length === 3"), 'list after the restart');
    const rows = await d.page.evaluate(NAMES);
    assert.match(rows[0], /^other\.bin: Failed · \d+%$/);
    assert.deepEqual(rows.slice(1), ['fast.txt: Completed · 100% · File missing', 'slow.bin: Completed · 100%']);
    assert.deepEqual(await d.buttons('other.bin'), ['Remove from list']);

    await d.click('other.bin', 'remove');
    await until(async () => (await d.page.evaluate("document.querySelectorAll('li.dl').length")) === 2, 'interrupted entry removed');
    await d.page.evaluate("window.guppyInternal.downloads.clearFinished()");
    await until(async () => (await d.page.evaluate("document.querySelectorAll('li.dl').length")) === 0, 'finished entries cleared');
    assert.equal(await d.page.evaluate("document.getElementById('empty').hidden"), false);
    assert.ok(fs.existsSync(path.join(folder, 'slow.bin')), 'clearing never deletes a file');
  } finally {
    if (g) await g.close();
    srv.close();
    fs.rmSync(folder, { recursive: true, force: true });
    fs.rmSync(profile, { recursive: true, force: true });
  }
});

test('opening a download never runs a program or a script: it is shown in its folder instead', { timeout: 180000 }, async () => {
  const marker = path.join(os.tmpdir(), `guppy-marker-${process.pid}.txt`);
  fs.rmSync(marker, { force: true });
  const files = {
    '/evil.bat': `@echo off\r\necho ran> "${marker}"\r\n`,
    '/evil.cmd': `@echo off\r\necho ran> "${marker}"\r\n`,
    '/evil.JS': `new ActiveXObject('WScript.Shell').Run('cmd /c echo ran> "${marker}"');`,
    '/evil.ps1': `Set-Content "${marker}" ran`,
    '/trick.bat.': `@echo off\r\necho ran> "${marker}"\r\n`,
    '/notes.txt': 'plain text',
  };
  const web = http.createServer((request, response) => {
    const name = decodeURIComponent(request.url);
    if (!(name in files)) { response.writeHead(404); return response.end(); }
    response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name.slice(1)}"` });
    response.end(files[name]);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dlo-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const p = pageTools(g);
  try {
    await until(async () => (await p.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const d = await p.openPage();
    const base = `http://127.0.0.1:${web.address().port}`;
    for (const name of Object.keys(files)) await p.start(base + name);
    await p.showPage();
    await until(async () => (await d.page.evaluate("document.querySelectorAll('li.dl').length")) === 6 && (await d.page.evaluate("[...document.querySelectorAll('.status')].every((s) => /^Completed/.test(s.textContent))")), 'six downloads completed', 40000);
    const entries = await g.invoke('test_downloads');
    const open = (id) => d.page.evaluate(`window.guppyInternal.downloads.open(${JSON.stringify(id)})`);
    const shown = () => g.invoke('test_log', { kind: 'download-shell', clear: true });

    await shown();
    const dangerous = entries.filter((e) => !e.name.endsWith('.txt'));
    assert.equal(dangerous.length, 5);
    for (const entry of dangerous) {
      assert.equal(await open(entry.id), true, entry.name);
      const events = await shown();
      assert.deepEqual(events.map((e) => [path.basename(e.path), e.reveal]), [[entry.name, true]], `${entry.name} is revealed, never opened`);
    }
    const text = entries.find((e) => e.name === 'notes.txt');
    assert.equal(await open(text.id), true);
    assert.deepEqual((await shown()).map((e) => [e.path, e.reveal]), [[text.savePath, false]], 'a document is opened with its program');
    assert.equal(await d.page.evaluate(`window.guppyInternal.downloads.showInFolder(${JSON.stringify(text.id)})`), true);
    assert.deepEqual((await shown()).map((e) => e.reveal), [true]);
    assert.equal(await open('C:/Windows/System32/notepad.exe'), false);
    assert.equal(await open('../../x'), false);
    assert.deepEqual(await shown(), [], 'an unknown id launches nothing');
    await sleep(1500);
    assert.equal(fs.existsSync(marker), false, 'no downloaded script ran');
    assert.equal(fs.readFileSync(path.join(folder, 'evil.bat'), 'utf8').includes('ran'), true, 'the file itself is intact');
  } finally {
    await g.close();
    web.close();
    fs.rmSync(marker, { force: true });
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test('a blob made in JavaScript, several downloads from one click and a download by location.href all save, and the tab stays on its page', { timeout: 240000 }, async () => {
  const web = http.createServer((request, response) => {
    if (request.url.startsWith('/dl/')) {
      const name = request.url.slice(4);
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}.txt"` });
      return response.end(`content of ${name}`);
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><title>Exports</title>
<button id="blob">blob</button><button id="multi">multi</button><button id="loc">loc</button>
<script>
document.getElementById('blob').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['a,b\\n1,2'], { type: 'text/csv' }));
  a.download = 'export.csv';
  a.click();
});
document.getElementById('multi').addEventListener('click', () => {
  for (const n of ['m1', 'm2', 'm3']) { const a = document.createElement('a'); a.href = '/dl/' + n; a.download = n + '.txt'; document.body.append(a); a.click(); }
});
document.getElementById('loc').addEventListener('click', () => { location.href = '/dl/loc1'; });
</script>`);
  });
  await new Promise((resolve) => web.listen(0, '127.0.0.1', resolve));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dlb-'));
  const g = await launchRaw({ language: 'en', env: { GUPPY_DOWNLOADS_DIR: folder } });
  const t = setup(g);
  try {
    await until(async () => (await t.tabs()).find((x) => x.active)?.title === 'Home', 'home');
    const [tab] = await t.tabs();
    const origin = `127.0.0.1:${web.address().port}`;
    await t.go(tab.id, `http://${origin}/`);
    await until(async () => (await t.tabs())[0].title === 'Exports', 'exports page');
    const page = await g.page(`${origin}/`);
    const click = async (id) => {
      const { x, y } = await page.evaluate(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const saved = (name) => fs.existsSync(path.join(folder, name)) && fs.readFileSync(path.join(folder, name), 'utf8');

    for (let attempt = 0; attempt < 3 && !(await t.named('export.csv')); attempt++) {
      await click('blob');
      await until(() => t.named('export.csv'), 'the blob download is listed', 6000).catch(() => null);
    }
    await until(() => t.named('export.csv'), 'the blob download is listed');
    assert.equal(await until(() => saved('export.csv'), 'the blob file is written'), 'a,b\n1,2');

    await click('multi');
    for (const name of ['m1', 'm2', 'm3']) assert.equal(await until(() => saved(`${name}.txt`), `${name} is written`), `content of ${name}`);

    await click('loc');
    assert.equal(await until(() => saved('loc1.txt'), 'the attachment is written'), 'content of loc1');
    await sleep(1500);
    const [kept] = await t.tabs();
    assert.equal(kept.title, 'Exports', 'the tab did not move to the attachment or an error page');
    assert.equal(kept.url, `http://${origin}/`);
    assert.equal((await t.list()).length, 5);
  } finally {
    await g.close();
    web.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
