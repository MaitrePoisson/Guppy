const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { startSlowServer } = require('../helpers/slow-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

// A guppy:// tab gives access to window.guppyInternal.downloads (the manager lives in main; ids only).
async function open(g) {
  const win = await g.app.firstWindow();
  await win.waitForLoadState('load');
  await win.evaluate(() => window.guppy.tabs.create('guppy://history'));
  const inPage = (code) => g.app.evaluate(({ webContents }, c) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://history'));
    return wc.executeJavaScript(c);
  }, code);
  await until(() => inPage('!!window.guppyInternal').catch(() => false), 'internal page');
  const call = (action, id) => inPage(`window.guppyInternal.downloads.${action}(${id === undefined ? '' : JSON.stringify(id)})`);
  const start = (url) => win.evaluate((u) => window.guppy.tabs.create(u), url);
  return { win, call, start, list: () => call('list'), find: async (name) => (await call('list')).find((e) => e.name === name) };
}

test('Downloads: automatic save, pause/resume, cancel, history kept after a restart, nothing in the real folder', { timeout: 180000 }, async () => {
  const srv = await startSlowServer();
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  const realDir = path.join(os.homedir(), 'Downloads');
  const realBefore = fs.existsSync(realDir) ? fs.readdirSync(realDir).sort() : [];
  const env = { GUPPY_DOWNLOADS_DIR: dl };
  let g = await launchApp({ env });
  let g2;
  try {
    const p = await open(g);
    assert.deepStrictEqual(await p.list(), []);

    // 1. Saved without any dialog, then paused: the byte count stops, resumed: it finishes with identical bytes.
    await p.start(srv.url + '/slow.bin');
    const first = await until(async () => { const e = await p.find('slow.bin'); return e?.receivedBytes > 0 && e; }, 'first bytes');
    assert.strictEqual(first.state, 'progressing');
    assert.strictEqual(first.savePath, path.join(dl, 'slow.bin'));
    assert.strictEqual(first.totalBytes, srv.size);
    assert.strictEqual(first.url, srv.url + '/slow.bin');
    assert.strictEqual(await p.call('pause', first.id), true);
    await until(async () => (await p.find('slow.bin')).state === 'paused', 'paused state');
    await sleep(500); // bytes already in flight may still land
    const frozen = (await p.find('slow.bin')).receivedBytes;
    await sleep(1200);
    assert.strictEqual((await p.find('slow.bin')).receivedBytes, frozen, 'no progress while paused');
    assert.strictEqual(await p.call('open', first.id), false); // not completed yet
    assert.strictEqual(await p.call('resume', first.id), true);
    const done = await until(async () => { const e = await p.find('slow.bin'); return e?.state === 'completed' && e; }, 'completion', 40000);
    assert.strictEqual(done.receivedBytes, srv.size);
    assert.strictEqual(typeof done.endedAt, 'number');
    assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(dl, 'slow.bin'))).digest('hex'), srv.hash);

    // 2. Same file name again: unique name, then cancelled while running.
    await p.start(srv.url + '/slow.bin');
    const second = await until(async () => { const e = await p.find('slow (1).bin'); return e?.receivedBytes > 0 && e; }, 'second download');
    assert.strictEqual(await p.call('cancel', second.id), true);
    await until(async () => (await p.find('slow (1).bin')).state === 'cancelled', 'cancelled');
    assert.strictEqual(await p.call('cancel', second.id), false);

    // 3. A quick one, and the actions refuse anything that is not an id of this list.
    await p.start(srv.url + '/fast.txt');
    const fast = await until(async () => { const e = await p.find('fast.txt'); return e?.state === 'completed' && e; }, 'fast download');
    assert.strictEqual(fs.readFileSync(path.join(dl, 'fast.txt'), 'utf8'), 'hello');
    assert.strictEqual(await p.call('open', 'C:/Windows/notepad.exe'), false);
    assert.strictEqual(await p.call('showInFolder', '../x'), false);
    await assert.rejects(p.call('remove', 5));
    await assert.rejects(p.call('pause', { id: fast.id }));
    // Removing takes the entry off the list, never the file.
    assert.strictEqual(await p.call('remove', fast.id), true);
    assert.strictEqual(await p.find('fast.txt'), undefined);
    assert.ok(fs.existsSync(path.join(dl, 'fast.txt')));

    // 4. A third one is left running while the app stops; on the file the state is written.
    await p.start(srv.url + '/other.bin');
    await until(async () => (await p.find('other.bin'))?.receivedBytes > 0, 'third download');
    const dir = g.dir;
    await g.close();
    g = null;

    g2 = await launchApp({ userDataDir: dir, env });
    const q = await open(g2);
    const after = await q.list();
    assert.deepStrictEqual(after.map((e) => [e.name, e.state]), [['other.bin', 'interrupted'], ['slow (1).bin', 'cancelled'], ['slow.bin', 'completed']]);
    assert.strictEqual(await q.call('pause', after[0].id), false); // no live item after a restart
    assert.deepStrictEqual(Object.keys(after[2]).sort(), ['endedAt', 'id', 'name', 'receivedBytes', 'savePath', 'startedAt', 'state', 'totalBytes', 'url']);

    const realAfter = fs.existsSync(realDir) ? fs.readdirSync(realDir).sort() : [];
    assert.deepStrictEqual(realAfter, realBefore, 'the real Downloads folder is untouched');
  } finally {
    srv.close();
    if (g) await g.close();
    if (g2) await g2.close();
  }
});

test('Downloads: the forced folder is ignored when the profile is not a temporary one', () => {
  // Pure rule, checked on the real function with a non-temporary profile path.
  const { resolveDir } = require('../../src/main/downloads');
  assert.strictEqual(resolveDir({ env: { GUPPY_DOWNLOADS_DIR: 'X:/forced' }, userData: path.join(os.homedir(), 'AppData', 'Roaming', 'Guppy'), fallback: 'real' }), 'real');
});
