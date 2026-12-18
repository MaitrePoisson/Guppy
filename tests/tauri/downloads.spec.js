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
