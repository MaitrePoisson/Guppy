const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { createUpdater, validFeedUrl, FIRST_CHECK_MS, EVERY_MS, ERROR_SHOWN_MS } = require('../../src/main/updater');

// Fake electron-updater: checkForUpdates is driven by the test (`onCheck`), timers are a manual clock.
function setup({ isPackaged = true, autoUpdate = true, env = {}, onCheck } = {}) {
  const au = new EventEmitter();
  au.calls = { check: 0, feed: [], install: [] };
  au.checkForUpdates = async () => { au.calls.check++; return onCheck ? onCheck(au) : undefined; };
  au.setFeedURL = (o) => au.calls.feed.push(o);
  au.quitAndInstall = (...a) => au.calls.install.push(a);
  const prefs = { autoUpdate };
  const pushed = [];
  const timeouts = [];
  const intervals = [];
  const timers = {
    setTimeout: (fn, ms) => { const t = { fn, ms, off: false }; timeouts.push(t); return t; },
    clearTimeout: (t) => { if (t) t.off = true; },
    setInterval: (fn, ms) => { const t = { fn, ms, off: false }; intervals.push(t); return t; },
    clearInterval: (t) => { if (t) t.off = true; },
  };
  const u = createUpdater({ autoUpdater: au, settings: { get: () => prefs }, isPackaged, env, notify: (s) => pushed.push(s), timers });
  return { au, u, prefs, pushed, timeouts, intervals };
}

test('starts idle with background download and install at quit', () => {
  const { au, u } = setup();
  assert.deepStrictEqual(u.getState(), { status: 'idle' });
  assert.strictEqual(au.autoDownload, true);
  assert.strictEqual(au.autoInstallOnAppQuit, true);
});

test('first check 30 s after start, then every 6 h', () => {
  const { u, timeouts, intervals } = setup();
  u.start();
  assert.strictEqual(timeouts[0].ms, FIRST_CHECK_MS);
  assert.strictEqual(FIRST_CHECK_MS, 30000);
  assert.strictEqual(intervals[0].ms, EVERY_MS);
  assert.strictEqual(EVERY_MS, 6 * 3600 * 1000);
  u.start(); // second call is ignored
  assert.strictEqual(timeouts.length, 1);
});

test('the first-check timer runs a check', async () => {
  const { au, u, timeouts } = setup();
  u.start();
  await timeouts[0].fn();
  assert.strictEqual(au.calls.check, 1);
});

test('full path: checking, available, downloading (progress), ready', async () => {
  const { au, u, pushed } = setup({
    onCheck: (a) => {
      a.emit('checking-for-update');
      a.emit('update-available', { version: '1.2.0' });
      a.emit('download-progress', { percent: 42.4 });
      a.emit('download-progress', { percent: 100 });
      a.emit('update-downloaded', { version: '1.2.0' });
    },
  });
  await u.check();
  assert.deepStrictEqual(pushed.map((s) => s.status), ['checking', 'available', 'downloading', 'downloading', 'ready']);
  assert.strictEqual(pushed[2].progress, 42);
  assert.deepStrictEqual(u.getState(), { status: 'ready', version: '1.2.0' });
  assert.strictEqual(au.calls.check, 1);
});

test('no update: back to idle', async () => {
  const { u, pushed } = setup({ onCheck: (a) => { a.emit('checking-for-update'); a.emit('update-not-available', { version: '1.0.0' }); } });
  await u.check();
  assert.strictEqual(u.getState().status, 'idle');
  assert.deepStrictEqual(pushed.map((s) => s.status), ['checking', 'idle']);
});

test('an updater that stays silent does not leave the state stuck on checking', async () => {
  const { u } = setup({ onCheck: async () => null });
  await u.check();
  assert.strictEqual(u.getState().status, 'idle');
});

test('autoUpdate=false: disabled, no check and nothing installed at quit', async () => {
  const { au, u, timeouts } = setup({ autoUpdate: false });
  u.start();
  assert.strictEqual(u.getState().status, 'disabled');
  assert.strictEqual(au.autoInstallOnAppQuit, false);
  assert.strictEqual(await u.check(), false);
  await timeouts[0].fn();
  assert.strictEqual(au.calls.check, 0);
});

test('setting turned off then on again, applied at once by refresh()', async () => {
  const { au, u, prefs, pushed } = setup();
  u.start();
  prefs.autoUpdate = false;
  u.refresh();
  assert.strictEqual(u.getState().status, 'disabled');
  assert.strictEqual(au.autoInstallOnAppQuit, false);
  assert.strictEqual(await u.check(), false);
  prefs.autoUpdate = true;
  u.refresh();
  assert.strictEqual(u.getState().status, 'idle');
  assert.strictEqual(au.autoInstallOnAppQuit, true);
  assert.deepStrictEqual(pushed.map((s) => s.status), ['disabled', 'idle']);
  assert.strictEqual(au.calls.check, 0);
});

test('development (not packaged, no feed): disabled, no check', async () => {
  const { au, u } = setup({ isPackaged: false });
  u.start();
  assert.strictEqual(u.getState().status, 'disabled');
  assert.strictEqual(await u.check(), false);
  assert.strictEqual(au.calls.check, 0);
  assert.strictEqual(au.calls.feed.length, 0);
});

test('GUPPY_UPDATE_URL: generic feed, also in development', async () => {
  const { au, u } = setup({ isPackaged: false, env: { GUPPY_UPDATE_URL: 'http://127.0.0.1:8099/updates' } });
  assert.deepStrictEqual(au.calls.feed, [{ provider: 'generic', url: 'http://127.0.0.1:8099/updates' }]);
  assert.strictEqual(au.forceDevUpdateConfig, true);
  assert.strictEqual(await u.check(), true);
  assert.strictEqual(au.calls.check, 1);
});

test('packaged app with GUPPY_UPDATE_URL: feed replaced, no forceDevUpdateConfig', () => {
  const { au } = setup({ env: { GUPPY_UPDATE_URL: 'https://example.org/up' } });
  assert.deepStrictEqual(au.calls.feed, [{ provider: 'generic', url: 'https://example.org/up' }]);
  assert.notStrictEqual(au.forceDevUpdateConfig, true);
});

test('feed URL: https, or http to this computer only; anything else is ignored', () => {
  assert.strictEqual(validFeedUrl('https://example.org/a'), 'https://example.org/a');
  assert.strictEqual(validFeedUrl('http://localhost:3000/'), 'http://localhost:3000/');
  assert.strictEqual(validFeedUrl('http://127.0.0.1/x'), 'http://127.0.0.1/x');
  for (const bad of ['http://example.org/', 'ftp://localhost/', 'file:///c:/x', 'javascript:1', 'nope', '', undefined, null, 5]) assert.strictEqual(validFeedUrl(bad), null, String(bad));
  const { au, u } = setup({ isPackaged: false, env: { GUPPY_UPDATE_URL: 'http://example.org/' } });
  assert.strictEqual(au.calls.feed.length, 0);
  u.start();
  assert.strictEqual(u.getState().status, 'disabled'); // an invalid feed does not open updates in development
});

test('GUPPY_UPDATE_DELAY_MS is honoured only with a valid feed', () => {
  const withFeed = setup({ env: { GUPPY_UPDATE_URL: 'http://localhost:1/', GUPPY_UPDATE_DELAY_MS: '50' } });
  withFeed.u.start();
  assert.strictEqual(withFeed.timeouts[0].ms, 50);
  const without = setup({ env: { GUPPY_UPDATE_DELAY_MS: '50' } });
  without.u.start();
  assert.strictEqual(without.timeouts[0].ms, FIRST_CHECK_MS);
  const junk = setup({ env: { GUPPY_UPDATE_URL: 'http://localhost:1/', GUPPY_UPDATE_DELAY_MS: 'abc' } });
  junk.u.start();
  assert.strictEqual(junk.timeouts[0].ms, FIRST_CHECK_MS);
});

test('never two checks at the same time', async () => {
  let release;
  const { au, u } = setup({ onCheck: () => new Promise((r) => { release = r; }) });
  const first = u.check();
  assert.strictEqual(u.getState().status, 'checking');
  assert.strictEqual(await u.check(), false);
  assert.strictEqual(await u.check(), false);
  assert.strictEqual(au.calls.check, 1);
  release();
  await first;
  assert.strictEqual(u.getState().status, 'idle');
  const again = u.check(); // free again
  assert.strictEqual(au.calls.check, 2);
  release();
  assert.strictEqual(await again, true);
});

test('no new check during a download or once an update is ready', async () => {
  const { au, u } = setup({ onCheck: (a) => { a.emit('update-available', { version: '2.0.0' }); a.emit('download-progress', { percent: 10 }); } });
  await u.check();
  assert.strictEqual(u.getState().status, 'downloading');
  assert.strictEqual(await u.check(), false);
  au.emit('update-downloaded', { version: '2.0.0' });
  assert.strictEqual(await u.check(), false);
  assert.strictEqual(au.calls.check, 1);
});

test('network error: error state with a short message, no exception, back to idle later', async () => {
  const { au, u, timeouts, pushed } = setup({ onCheck: () => { throw new Error('net::ERR_INTERNET_DISCONNECTED\n    at stack line ' + 'x'.repeat(300)); } });
  await u.check(); // must not throw
  const s = u.getState();
  assert.strictEqual(s.status, 'error');
  assert.strictEqual(s.error, 'net::ERR_INTERNET_DISCONNECTED');
  assert.ok(s.error.length <= 120);
  assert.strictEqual(au.calls.check, 1); // no retry loop
  const back = timeouts[timeouts.length - 1];
  assert.strictEqual(back.ms, ERROR_SHOWN_MS);
  back.fn();
  assert.strictEqual(u.getState().status, 'idle');
  assert.deepStrictEqual(pushed.map((p) => p.status), ['checking', 'error', 'idle']);
});

test('the error event and the rejected promise report one error only', async () => {
  const { au, u, pushed } = setup({ onCheck: (a) => { a.emit('error', new Error('boom')); throw new Error('boom'); } });
  await u.check();
  assert.strictEqual(pushed.filter((p) => p.status === 'error').length, 1);
  assert.strictEqual(au.calls.check, 1);
});

test('an error during the download is reported, then a new check is possible', async () => {
  const { au, u } = setup({ onCheck: (a) => { a.emit('update-available', { version: '2.0.0' }); a.emit('download-progress', { percent: 5 }); a.emit('error', new Error('sha512 checksum mismatch')); } });
  await u.check();
  assert.deepStrictEqual(u.getState(), { status: 'error', error: 'sha512 checksum mismatch' });
  assert.strictEqual(await u.check(), true);
  assert.strictEqual(au.calls.check, 2);
});

test('installNow: only when ready, silent and restarting; never otherwise', async () => {
  const { au, u } = setup({ onCheck: (a) => { a.emit('update-available', { version: '2.0.0' }); a.emit('update-downloaded', { version: '2.0.0' }); } });
  assert.strictEqual(u.installNow(), false);
  await u.check();
  assert.strictEqual(u.installNow(), true);
  assert.deepStrictEqual(au.calls.install, [[true, true]]);
});

test('installNow refused once the setting is turned off', async () => {
  const { au, u, prefs } = setup({ onCheck: (a) => a.emit('update-downloaded', { version: '2.0.0' }) });
  await u.check();
  prefs.autoUpdate = false;
  assert.strictEqual(u.installNow(), false);
  assert.strictEqual(au.calls.install.length, 0);
});

test('identical states are pushed once; a throwing notify does not break the update', async () => {
  const { au, u, pushed } = setup({ onCheck: (a) => { a.emit('download-progress', { percent: 3.2 }); a.emit('download-progress', { percent: 3.4 }); a.emit('download-progress', { percent: 250 }); } });
  await u.check();
  assert.deepStrictEqual(pushed.map((p) => p.progress ?? null), [null, 3, 100]); // checking, 3 %, clamped
  const boom = new EventEmitter();
  boom.checkForUpdates = async () => { boom.emit('update-not-available', {}); };
  boom.setFeedURL = () => {};
  const u2 = createUpdater({ autoUpdater: boom, settings: { get: () => ({}) }, isPackaged: true, notify: () => { throw new Error('window gone'); } });
  await u2.check();
  assert.strictEqual(u2.getState().status, 'idle');
});

test('dispose cancels every timer', () => {
  const { u, timeouts, intervals } = setup();
  u.start();
  u.dispose();
  assert.ok(timeouts[0].off && intervals[0].off);
});

test('packaging: electron-updater is a run-time dependency and the feed is GitHub', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.join(__dirname, '..', '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies['electron-updater'], 'electron-updater must be in dependencies');
  assert.ok(!pkg.devDependencies['electron-updater']);
  const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  assert.match(yml, /^publish:\s*\r?\n\s+provider: github\r?\n\s+owner: MaitrePoisson\r?\n\s+repo: Guppy/m);
});

test('test run (feed + short delay): whole package, no blockmap; a normal feed keeps differential downloads', () => {
  assert.strictEqual(setup({ env: { GUPPY_UPDATE_URL: 'http://localhost:1/', GUPPY_UPDATE_DELAY_MS: '50' } }).au.disableDifferentialDownload, true);
  assert.strictEqual(setup({ env: { GUPPY_UPDATE_URL: 'https://example.org/up/' } }).au.disableDifferentialDownload, undefined);
  assert.strictEqual(setup().au.disableDifferentialDownload, undefined);
});

test('no release published (404 / missing channel) is "up to date", never an error', async () => {
  for (const msg of ['Cannot find channel "latest.yml" update info: Error: 404', 'HttpError: 404 Not Found']) {
    const { u, pushed } = setup({ onCheck: (a) => { a.emit('error', new Error(msg)); throw new Error(msg); } });
    await u.check();
    assert.strictEqual(u.getState().status, 'idle');
    assert.ok(!pushed.some((p) => p.status === 'error'));
  }
});
