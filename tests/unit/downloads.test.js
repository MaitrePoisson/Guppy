const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../../src/main/store');
const { createDownloads, sanitizeName, uniquePath, nextState, cap, resolveDir, MAX } = require('../../src/main/downloads');

// Minimal DownloadItem: same events and methods as Electron's, driven by the test.
class FakeItem extends EventEmitter {
  constructor(filename, total = 1000, url = 'https://a.test/f.bin') {
    super();
    Object.assign(this, { filename, total, url, received: 0, paused: false, resumable: true, savePath: null });
  }
  getFilename() { return this.filename; }
  getURL() { return this.url; }
  getTotalBytes() { return this.total; }
  getReceivedBytes() { return this.received; }
  setSavePath(p) { this.savePath = p; }
  isPaused() { return this.paused; }
  canResume() { return this.resumable; }
  pause() { this.paused = true; this.emit('updated', {}, 'progressing'); }
  resume() { this.paused = false; this.emit('updated', {}, 'progressing'); }
  cancel() { this.emit('done', {}, 'cancelled'); }
  progress(n) { this.received = n; this.emit('updated', {}, 'progressing'); }
  finish() { this.received = this.total; this.emit('done', {}, 'completed'); }
}

const setup = (opts = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dl-'));
  const file = path.join(dir, 'downloads.json');
  const calls = { open: [], show: [], changes: 0 };
  const shell = { openPath: async (p) => { calls.open.push(p); return ''; }, showItemInFolder: (p) => calls.show.push(p) };
  const d = createDownloads({ store: new JsonStore(file, []), getDir: () => path.join(dir, 'dl'), shell, onChange: () => calls.changes++, delay: 5, ...opts });
  return { dir, file, calls, d, onDisk: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
};

test('sanitizeName: separators, control characters and reserved names are neutralised', () => {
  assert.strictEqual(sanitizeName('..\\..\\evil.txt'), '.._.._evil.txt');
  assert.strictEqual(sanitizeName('a/b:c*d?.txt'), 'a_b_c_d_.txt');
  assert.strictEqual(sanitizeName('x\u0000y\u001f.bin'), 'x_y_.bin');
  for (const n of ['CON', 'nul.txt', 'Com1.tar.gz', 'LPT9']) assert.ok(sanitizeName(n).startsWith('_'), n);
  assert.strictEqual(sanitizeName('console.txt'), 'console.txt');
  for (const n of ['', '   ', '..', '...', null, undefined]) assert.strictEqual(sanitizeName(n), 'download');
  assert.strictEqual(sanitizeName('report. . '), 'report');
});

test('sanitizeName: long names keep their extension', () => {
  const n = sanitizeName('x'.repeat(500) + '.pdf');
  assert.strictEqual(n.length, 200);
  assert.ok(n.endsWith('.pdf'));
});

test('uniquePath: name, name (1).ext, name (2).ext, extensionless and dot files', () => {
  const taken = new Set([path.join('d', 'a.txt'), path.join('d', 'a (1).txt'), path.join('d', 'noext'), path.join('d', '.env')]);
  const t = (p) => taken.has(p);
  assert.strictEqual(uniquePath('d', 'b.txt', t), path.join('d', 'b.txt'));
  assert.strictEqual(uniquePath('d', 'a.txt', t), path.join('d', 'a (2).txt'));
  assert.strictEqual(uniquePath('d', 'noext', t), path.join('d', 'noext (1)'));
  assert.strictEqual(uniquePath('d', '.env', t), path.join('d', '.env (1)'));
});

test('nextState: transitions of updated and done events', () => {
  assert.strictEqual(nextState('updated', 'progressing', false), 'progressing');
  assert.strictEqual(nextState('updated', 'progressing', true), 'paused');
  assert.strictEqual(nextState('updated', 'interrupted', false), 'interrupted');
  assert.strictEqual(nextState('done', 'completed', false), 'completed');
  assert.strictEqual(nextState('done', 'cancelled', false), 'cancelled');
  assert.strictEqual(nextState('done', 'interrupted', false), 'interrupted');
  assert.strictEqual(nextState('done', 'progressing', false), 'interrupted'); // never "done" while running
  assert.strictEqual(nextState('done', 'nonsense', false), 'interrupted');
});

test('cap: keeps the newest, drops the oldest finished, never a running one', () => {
  const mk = (n, state) => Array.from({ length: n }, (_, i) => ({ id: String(i), state }));
  assert.strictEqual(cap(mk(MAX, 'completed')).length, MAX);
  const over = cap([...mk(MAX, 'completed'), { id: 'old', state: 'completed' }]);
  assert.strictEqual(over.length, MAX);
  assert.ok(!over.some((e) => e.id === 'old'));
  const running = cap([...mk(MAX, 'completed'), { id: 'run', state: 'progressing' }]);
  assert.strictEqual(running.length, MAX);
  assert.ok(running.some((e) => e.id === 'run'));
  assert.ok(!running.some((e) => e.id === String(MAX - 1))); // the oldest finished one went instead
});

test('resolveDir: the forced folder only counts in a temporary profile', () => {
  const tmp = path.join(os.tmpdir());
  const env = { GUPPY_DOWNLOADS_DIR: 'C:/forced' };
  assert.strictEqual(resolveDir({ env, userData: path.join(tmp, 'guppy-x'), fallback: 'real' }), 'C:/forced');
  assert.strictEqual(resolveDir({ env, userData: path.join(tmp, '..', 'elsewhere', 'Guppy'), tmp, fallback: 'real' }), 'real');
  assert.strictEqual(resolveDir({ env, userData: tmp, fallback: 'real' }), 'real');
  assert.strictEqual(resolveDir({ env: {}, userData: path.join(tmp, 'guppy-x'), fallback: 'real' }), 'real');
});

test('download: automatic save path (sanitised, unique), entry fields', () => {
  const { d, dir } = setup();
  const a = new FakeItem('..\\x/report.pdf');
  const b = new FakeItem('..\\x/report.pdf'); // same name while the first is still running
  d.track(a);
  d.track(b);
  assert.strictEqual(a.savePath, path.join(dir, 'dl', '.._x_report.pdf'));
  assert.strictEqual(b.savePath, path.join(dir, 'dl', '.._x_report (1).pdf'));
  const [nb, na] = d.list();
  assert.deepStrictEqual(Object.keys(na).sort(), ['endedAt', 'id', 'live', 'missing', 'name', 'receivedBytes', 'resumable', 'savePath', 'startedAt', 'state', 'totalBytes', 'url']);
  assert.deepStrictEqual([na.state, na.endedAt, na.url, nb.name], ['progressing', null, 'https://a.test/f.bin', '.._x_report (1).pdf']);
});

test('download: an existing file on disk is never overwritten', () => {
  const { d, dir } = setup();
  fs.mkdirSync(path.join(dir, 'dl'));
  fs.writeFileSync(path.join(dir, 'dl', 'f.bin'), 'x');
  const item = new FakeItem('f.bin');
  d.track(item);
  assert.strictEqual(item.savePath, path.join(dir, 'dl', 'f (1).bin'));
});

test('download: progress, pause, resume, completion', () => {
  const { d, calls } = setup();
  const item = new FakeItem('f.bin', 1000);
  const id = d.track(item);
  item.progress(400);
  assert.strictEqual(d.list()[0].receivedBytes, 400);
  assert.strictEqual(d.pause(id), true);
  assert.strictEqual(d.list()[0].state, 'paused');
  assert.strictEqual(d.pause(id), false); // already paused
  assert.strictEqual(d.resume(id), true);
  assert.strictEqual(d.list()[0].state, 'progressing');
  item.finish();
  const e = d.list()[0];
  assert.deepStrictEqual([e.state, e.receivedBytes, typeof e.endedAt], ['completed', 1000, 'number']);
  assert.strictEqual(d.pause(id), false); // finished: nothing to pause
  assert.ok(calls.changes > 0);
});

test('download: cancel leads to cancelled, then the same name is free again', () => {
  const { d } = setup();
  const item = new FakeItem('f.bin');
  const id = d.track(item);
  assert.strictEqual(d.cancel(id), true);
  assert.strictEqual(d.list()[0].state, 'cancelled');
  assert.strictEqual(d.cancel(id), false);
  const again = new FakeItem('f.bin');
  d.track(again);
  assert.strictEqual(path.basename(again.savePath), 'f.bin');
});

test('download: a network interruption is kept, resumable only when the item can', () => {
  const { d } = setup();
  const item = new FakeItem('f.bin');
  const id = d.track(item);
  item.resumable = false;
  item.emit('updated', {}, 'interrupted');
  assert.strictEqual(d.list()[0].state, 'interrupted');
  assert.strictEqual(d.resume(id), true); // acted upon but the item refuses
  assert.strictEqual(d.list()[0].state, 'interrupted');
  item.resumable = true;
  d.resume(id);
  assert.strictEqual(d.list()[0].state, 'progressing');
});

test('list: live, resumable and missing flags tell the page which buttons make sense', () => {
  let present = false; // the target name must be free while tracking
  const { d } = setup({ exists: () => present });
  const item = new FakeItem('f.bin');
  const id = d.track(item);
  present = true;
  assert.deepStrictEqual([d.list()[0].live, d.list()[0].resumable, d.list()[0].missing], [true, false, false]); // running: Pause, not Resume
  d.pause(id);
  assert.strictEqual(d.list()[0].resumable, true);
  item.resumable = false;
  assert.strictEqual(d.list()[0].resumable, false);
  item.resumable = true;
  d.resume(id);
  item.finish();
  assert.deepStrictEqual([d.list()[0].live, d.list()[0].resumable, d.list()[0].missing], [false, false, false]);
  present = false; // the file is gone
  assert.strictEqual(d.list()[0].missing, true);
});

test('persistence: atomic file, progress throttled, state changes written at once', async () => {
  const { d, onDisk } = setup({ delay: 40 });
  const item = new FakeItem('f.bin');
  const id = d.track(item);
  assert.strictEqual(onDisk()[0].state, 'progressing');
  item.progress(100);
  item.progress(200);
  assert.strictEqual(onDisk()[0].receivedBytes, 0); // not written yet
  await new Promise((r) => setTimeout(r, 120));
  assert.strictEqual(onDisk()[0].receivedBytes, 200);
  d.pause(id);
  assert.strictEqual(onDisk()[0].state, 'paused'); // immediate
  item.progress(300);
  d.flush();
  assert.strictEqual(onDisk()[0].receivedBytes, 300);
});

test('startup: progressing and paused entries become interrupted, history is kept', () => {
  const { d, file, dir } = setup();
  const a = new FakeItem('a.bin'); const b = new FakeItem('b.bin'); const c = new FakeItem('c.bin');
  const [ia, ib] = [d.track(a), d.track(b)];
  d.track(c); c.finish();
  d.pause(ib);
  const before = d.list();
  assert.deepStrictEqual(before.map((e) => e.state), ['completed', 'paused', 'progressing']);
  const again = createDownloads({ store: new JsonStore(file, []), getDir: () => dir, shell: {} });
  assert.deepStrictEqual(again.list().map((e) => e.state), ['completed', 'interrupted', 'interrupted']);
  assert.deepStrictEqual(again.list().map((e) => e.id), before.map((e) => e.id));
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8'))[2].state, 'interrupted'); // rewritten
  assert.strictEqual(again.pause(ia), false); // no live item after a restart
  assert.strictEqual(again.cancel(ia), false);
});

test('startup: invalid file contents are ignored', () => {
  const { file, dir } = setup();
  fs.writeFileSync(file, JSON.stringify([null, 5, { id: 'x' }, { id: 'ok', name: 'n', url: 'u', savePath: 'p', totalBytes: 1, receivedBytes: 1, state: 'completed', startedAt: 1, endedAt: 2 }, { id: 'bad', name: 'n', url: 'u', savePath: 'p', totalBytes: 1, receivedBytes: 1, state: 'weird', startedAt: 1 }]));
  const d = createDownloads({ store: new JsonStore(file, []), getDir: () => dir, shell: {} });
  assert.deepStrictEqual(d.list().map((e) => e.id), ['ok']);
  fs.writeFileSync(file, '{"not":"a list"}');
  assert.deepStrictEqual(createDownloads({ store: new JsonStore(file, []), getDir: () => dir, shell: {} }).list(), []);
});

test('open and showInFolder: only a completed download whose file is present, by id', async () => {
  const { d, calls } = setup();
  const item = new FakeItem('f.bin');
  const id = d.track(item);
  assert.strictEqual(await d.open(id), false); // running
  assert.strictEqual(d.showInFolder(id), false);
  fs.writeFileSync(item.savePath, 'data');
  item.finish();
  assert.strictEqual(await d.open(id), true);
  assert.strictEqual(d.showInFolder(id), true);
  assert.deepStrictEqual([calls.open, calls.show], [[item.savePath], [item.savePath]]);
  fs.rmSync(item.savePath);
  assert.strictEqual(await d.open(id), false); // file gone
  assert.strictEqual(d.showInFolder(id), false);
  assert.strictEqual(await d.open('../../etc/passwd'), false); // an id, never a path
  assert.strictEqual(await d.open(42), false);
});

test('remove: the entry only, never the file, never a running download', () => {
  const { d, onDisk } = setup();
  const done = new FakeItem('a.bin'); const run = new FakeItem('b.bin');
  const idDone = d.track(done); const idRun = d.track(run);
  fs.writeFileSync(done.savePath, 'data');
  done.finish();
  assert.strictEqual(d.remove(idRun), false);
  assert.strictEqual(d.remove(idDone), true);
  assert.strictEqual(d.remove(idDone), false);
  assert.ok(fs.existsSync(done.savePath));
  assert.deepStrictEqual(onDisk().map((e) => e.id), [idRun]);
});

test('clearFinished: keeps running downloads, returns how many were removed', () => {
  const { d } = setup();
  const a = new FakeItem('a.bin'); const b = new FakeItem('b.bin'); const c = new FakeItem('c.bin');
  d.track(a); d.track(b); d.track(c);
  a.finish(); b.cancel();
  assert.strictEqual(d.clearFinished(), 2);
  assert.deepStrictEqual(d.list().map((e) => e.name), ['c.bin']);
  assert.strictEqual(d.clearFinished(), 0);
});

test('cap: the list never exceeds the maximum', () => {
  const { d } = setup({ delay: 100000 });
  for (let i = 0; i < MAX + 5; i++) { const it = new FakeItem(`f${i}.bin`); d.track(it); it.finish(); }
  assert.strictEqual(d.list().length, MAX);
  assert.strictEqual(d.list()[0].name, `f${MAX + 4}.bin`);
  d.flush();
});

test('stop: what Chromium cancels while the app quits is recorded as interrupted, a user cancel before stays cancelled', () => {
  const { d } = setup();
  const a = new FakeItem('a.bin'); const b = new FakeItem('b.bin');
  d.track(a); d.track(b);
  b.cancel(); // before quitting: the user's choice
  d.stop();
  a.cancel(); // Chromium at shutdown
  assert.deepStrictEqual(d.list().map((e) => e.state), ['cancelled', 'interrupted']);
});

test('open never runs a program or script: it shows it in its folder', async () => {
  const { d, calls } = setup();
  for (const name of ['setup.exe', 'run.BAT', 'x.lnk', 'a.js']) {
    const item = new FakeItem(name);
    const id = d.track(item);
    fs.writeFileSync(item.savePath, 'data');
    item.finish();
    assert.strictEqual(await d.open(id), true);
  }
  assert.deepStrictEqual(calls.open, []);
  assert.strictEqual(calls.show.length, 4);
});
