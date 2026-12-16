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
    assert.deepStrictEqual(Object.keys(after[2]).sort(), ['endedAt', 'id', 'live', 'missing', 'name', 'receivedBytes', 'resumable', 'savePath', 'startedAt', 'state', 'totalBytes', 'url']);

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

// ---- guppy://downloads page ----
const { SHOTS_DIR } = require('../helpers/launch');

test('Downloads page: Ctrl+J, live progress, keyboard, pause/resume/cancel/remove, missing file, persistence', { timeout: 240000 }, async () => {
  const srv = await startSlowServer();
  const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dlp-'));
  const env = { GUPPY_DOWNLOADS_DIR: dl };
  let g = await launchApp({ env });
  let g2;
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    const inPage = (app) => (code) => app.app.evaluate(({ webContents }, c) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://downloads'));
      return wc.executeJavaScript(c);
    }, code);
    const key = (app, keyCode) => app.app.evaluate(({ webContents }, k) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://downloads'));
      for (const type of ['keyDown', 'char', 'keyUp']) wc.sendInputEvent({ type, keyCode: k });
    }, keyCode);
    // Ctrl+J as the menu accelerator: sent to a tab's contents (the first tab shows a guppy:// page).
    const ctrlJ = (app) => app.app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((x) => x.getURL().startsWith('guppy://') && !x.getURL().startsWith('guppy://downloads'));
      for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'J', modifiers: ['control'] });
    });
    const P = inPage(g);
    // Row helpers evaluated in the page: `R(name)` is the row of that file.
    const R = (name) => `[...document.querySelectorAll('li.dl')].find((li) => li.querySelector('.open > span').textContent === ${JSON.stringify(name)})`;
    const rowText = (name, sel) => P(`${R(name)}?.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
    const status = (name) => rowText(name, '.status');
    const click = (name, act) => P(`${R(name)}.querySelector('[data-act=${act}]').click()`);

    // Ctrl+J opens the page (a single tab, reused); empty list.
    const active = async () => (await win.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    await until(() => g.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((x) => x.getURL().startsWith('guppy://home'))), 'home tab');
    await ctrlJ(g);
    await until(async () => (await active()).url === 'guppy://downloads', 'Ctrl+J');
    await until(() => P("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'page ready');
    await until(() => P("!document.getElementById('empty').hidden && document.querySelectorAll('li.dl').length === 0").catch(() => false), 'empty state');
    assert.strictEqual(await P("document.getElementById('empty').textContent"), 'No downloads.');

    // A: progress shown live, paused with the keyboard (focus stays), resumed with a click, completed.
    await win.evaluate((u) => window.guppy.tabs.create(u), srv.url + '/slow.bin');
    await win.evaluate(async () => { const t = (await window.guppy.tabs.list()).find((x) => x.url === 'guppy://downloads'); window.guppy.tabs.activate(t.id); });
    await until(async () => Number(await P(`${R('slow.bin')}?.querySelector('[role=progressbar]').getAttribute('aria-valuenow') ?? 0`)) > 0, 'progress bar moves');
    assert.match(await status('slow.bin'), /^In progress · \d+%$/);
    assert.match(await rowText('slow.bin', '.open > small:not(.status)'), /^127\.0\.0\.1 · .+ \/ 2 MB · /);
    assert.strictEqual(await P(`${R('slow.bin')}.querySelector('[data-act=toggle]').textContent`), 'Pause');
    assert.strictEqual(await P(`${R('slow.bin')}.querySelector('[data-act=open]').hidden`), true);
    await P(`${R('slow.bin')}.querySelector('[data-act=toggle]').focus()`);
    await key(g, 'Return');
    await until(async () => /^Paused/.test(await status('slow.bin')), 'paused by keyboard');
    assert.strictEqual(await P(`${R('slow.bin')}.querySelector('[data-act=toggle]').textContent`), 'Resume');
    assert.strictEqual(await P("document.activeElement.dataset.act + ':' + document.activeElement.textContent"), 'toggle:Resume', 'focus kept across the live refresh');
    await click('slow.bin', 'toggle');
    await until(async () => /^Completed/.test(await status('slow.bin') ?? ''), 'completed', 40000);
    assert.strictEqual(await status('slow.bin'), 'Completed · 100%');
    assert.match(await rowText('slow.bin', '.open > small:not(.status)'), /^127\.0\.0\.1 · 2 MB · /);
    assert.strictEqual(await P(`${R('slow.bin')}.querySelector('[role=progressbar]').getAttribute('aria-valuenow')`), '100');
    assert.deepStrictEqual(await P(`[...${R('slow.bin')}.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent + (b.disabled ? '!' : ''))`), ['Open file', 'Show in folder', 'Remove from list']);

    // B: a quick one. C: cancelled with its button. D: left paused.
    await win.evaluate((u) => window.guppy.tabs.create(u), srv.url + '/fast.txt');
    await until(async () => /^Completed/.test(await status('fast.txt') ?? ''), 'fast.txt');
    await win.evaluate((u) => window.guppy.tabs.create(u), srv.url + '/slow.bin');
    await until(async () => /^In progress · [1-9]\d*%/.test(await status('slow (1).bin') ?? ''), 'second download');
    assert.deepStrictEqual(await P(`[...${R('slow (1).bin')}.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent)`), ['Pause', 'Cancel']);
    await click('slow (1).bin', 'cancel');
    await until(async () => /^Cancelled/.test(await status('slow (1).bin')), 'cancelled');
    assert.deepStrictEqual(await P(`[...${R('slow (1).bin')}.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent)`), ['Remove from list']);
    await win.evaluate((u) => window.guppy.tabs.create(u), srv.url + '/other.bin');
    await until(async () => /^In progress · [1-9]\d*%/.test(await status('other.bin') ?? ''), 'third download');
    await click('other.bin', 'toggle');
    await until(async () => /^Paused/.test(await status('other.bin')), 'paused by click');
    // Everything is on the page at once, and the page was told by an event, not by polling.
    await win.evaluate(async () => { const t = (await window.guppy.tabs.list()).find((x) => x.url === 'guppy://downloads'); window.guppy.tabs.activate(t.id); });
    await sleep(600);
    const b64 = await g.app.evaluate(async ({ webContents }) => (await webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://downloads')).capturePage()).toPNG().toString('base64'));
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOTS_DIR, 'downloads.png'), Buffer.from(b64, 'base64'));

    // Remove from the list: the row goes, the file stays.
    await click('slow (1).bin', 'remove');
    await until(async () => (await P(`${R('slow (1).bin')} ? 1 : 0`)) === 0, 'row removed');
    assert.ok(fs.existsSync(path.join(dl, 'slow.bin')));
    // A finished file deleted from the disk: "File missing", Open file disabled (seen when the page comes back in front).
    fs.rmSync(path.join(dl, 'fast.txt'));
    await P("window.dispatchEvent(new Event('focus'))");
    await until(async () => /File missing/.test(await status('fast.txt')), 'file missing');
    assert.strictEqual(await P(`${R('fast.txt')}.querySelector('[data-act=open]').disabled`), true);
    assert.strictEqual(await P(`${R('fast.txt')}.querySelector('[data-act=remove]').disabled`), false);
    assert.strictEqual(await P(`${R('slow.bin')}.querySelector('[data-act=open]').disabled`), false);

    // Persistence: after a restart the list is back (the running one is now "Failed"); the page itself is not restored.
    const dir = g.dir;
    await g.close();
    g = null;
    g2 = await launchApp({ userDataDir: dir, env });
    await (await g2.app.firstWindow()).waitForLoadState('load');
    await until(() => g2.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((x) => x.getURL().startsWith('guppy://home'))), 'first tab');
    assert.ok(!(await g2.app.evaluate(({ webContents }) => webContents.getAllWebContents().some((x) => x.getURL().startsWith('guppy://downloads')))), 'the page is not in the restored session');
    await ctrlJ(g2);
    const Q = inPage(g2);
    await until(() => Q("document.querySelectorAll('li.dl').length === 3").catch(() => false), 'list after restart');
    assert.deepStrictEqual(await Q("[...document.querySelectorAll('li.dl')].map((li) => li.querySelector('.open > span').textContent + ': ' + li.querySelector('.status').textContent)"),
      ['other.bin: Failed · ' + (await Q("document.querySelector('li.dl .status').textContent.split(' · ')[1]")), 'fast.txt: Completed · 100% · File missing', 'slow.bin: Completed · 100%']);
  } finally {
    srv.close();
    if (g) await g.close();
    if (g2) await g2.close();
  }
});
