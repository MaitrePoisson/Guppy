// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const net = require('net');
const { launchApp } = require('../helpers/launch');
const { startUpdateServer } = require('../../tools/update-server');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

const pkg = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(4096)]);
const NEXT = '99.0.0';
const feedOf = (url) => `${url}/releases/latest`;
const envFor = (url, timeout) => ({ GUPPY_UPDATE_URL: feedOf(url), GUPPY_UPDATE_DELAY_MS: '500', GUPPY_TEST_UPDATE_TIMEOUT_MS: String(timeout) });

async function closedPort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address();
  await new Promise((r) => s.close(r));
  return `http://127.0.0.1:${port}`;
}

async function withApp(url, body, timeout = 1500) {
  const g = await launchApp({ env: envFor(url, timeout) });
  const page = g.ui;
  await page.evaluate(() => { window.__statuses = []; window.guppy.update.onState((s) => window.__statuses.push(s.status)); });
  const api = {
    g,
    state: () => page.evaluate(() => window.guppy.update.get()),
    statuses: () => page.evaluate(() => window.__statuses),
    check: () => page.evaluate(() => window.guppy.update.check()),
    install: () => page.evaluate(() => window.__TAURI__.core.invoke('update_install')),
    settle: async (label, ms = 15000) => until(async () => { const s = await api.state(); return !['checking', 'downloading'].includes(s.status) && s; }, label, ms),
  };
  try { await body(api); } finally {
    await g.close();
    assert.throws(() => process.kill(g.pid, 0), 'no process left behind');
  }
}

test('Update failures: a feed that says "no release" or fails on the server is not an error in the background', { timeout: 120000 }, async () => {
  for (const status of [404, 500]) {
    const s = await startUpdateServer({ version: NEXT, pkg, status });
    try {
      await withApp(s.url, async (app) => {
        await until(() => s.requests.length > 0, `feed asked (${status})`);
        const state = await app.settle(`settled (${status})`);
        assert.strictEqual(state.status, 'idle', `status ${status} -> idle (the plugin reads a 5xx on the check as "no version")`);
        assert.ok(!(await app.statuses()).includes('error'));
      });
    } finally { await s.close(); }
  }
});

test('Update failures: a closed port is quiet in the background and "offline" when asked', { timeout: 120000 }, async () => {
  await withApp(await closedPort(), async (app) => {
    await sleep(7000);
    assert.strictEqual((await app.state()).status, 'idle');
    assert.ok(!(await app.statuses()).includes('error'));
    await app.check();
    const state = await until(async () => { const s = await app.state(); return s.status === 'error' && s; }, 'offline error');
    assert.strictEqual(state.kind, 'offline');
  }, 6000);
});

test('Update failures: a silent server is quiet in the background, "timeout" when asked, and a second check starts again', { timeout: 120000 }, async () => {
  const s = await startUpdateServer({ version: NEXT, pkg, hang: true });
  try {
    await withApp(s.url, async (app) => {
      await until(() => s.requests.length === 1, 'background check asked');
      assert.strictEqual((await app.settle('background settled', 6000)).status, 'idle');
      assert.ok(!(await app.statuses()).includes('error'));
      for (const asked of [2, 3]) {
        const begin = Date.now();
        await app.check();
        const state = await until(async () => { const x = await app.state(); return x.status === 'error' && x; }, `timeout error #${asked - 1}`, 10000);
        assert.strictEqual(state.kind, 'timeout');
        assert.ok(Date.now() - begin < 10000);
        assert.strictEqual(s.requests.length, asked, 'the second manual check really asked again');
      }
    });
  } finally { await s.close(); }
});

test('Update failures: a package that fails (500, cut body, wrong signature) is an error and never ready', { timeout: 180000 }, async () => {
  const cases = [
    [{ packageStatus: 500, badSignature: true }, 'server'],
    [{ truncate: true, badSignature: true }, 'interrupted'],
    [{ badSignature: true }, 'signature'],
  ];
  for (const [options, kind] of cases) {
    const s = await startUpdateServer({ version: NEXT, pkg, ...options });
    try {
      await withApp(s.url, async (app) => {
        await until(async () => (await app.state()).status === 'available', 'offered', 20000);
        await sleep(500);
        assert.deepStrictEqual(s.requests.filter((r) => r.endsWith('.exe')), [], 'nothing is downloaded before the user asks');
        assert.strictEqual(await app.install(), true);
        const state = await until(async () => { const x = await app.state(); return x.status === 'error' && x; }, `error ${kind}`, 20000);
        assert.strictEqual(state.kind, kind);
        assert.ok(!(await app.statuses()).includes('ready'));
        assert.strictEqual(await app.install(), false, 'update_install is refused');
      });
    } finally { await s.close(); }
  }
});

test('Update failures: the same or a lower version is "up to date" and the package is never requested', { timeout: 120000 }, async () => {
  const current = require('../../package.json').version;
  for (const version of [current, '0.0.1']) {
    const s = await startUpdateServer({ version, pkg, badSignature: true });
    try {
      await withApp(s.url, async (app) => {
        await until(() => s.requests.length > 0, `feed asked (${version})`);
        assert.strictEqual((await app.settle('settled')).status, 'idle');
        await sleep(500);
        assert.deepStrictEqual(s.requests.filter((r) => r.endsWith('.exe')), []);
        assert.ok(!(await app.statuses()).some((x) => ['available', 'downloading', 'ready', 'error'].includes(x)));
      });
    } finally { await s.close(); }
  }
});

test('Update failures: versions are compared as numbers, 1.100.0 is offered and 1.9.0 is not', { timeout: 120000 }, async () => {
  const [major, minor] = require('../../package.json').version.split('.').map(Number);
  assert.ok(major === 1 && minor >= 10 && minor <= 99, 'the fixed versions of this test need a 1.10 to 1.99 build');
  const offered = await startUpdateServer({ version: '1.100.0', pkg, badSignature: true });
  try {
    await withApp(offered.url, async (app) => {
      await until(async () => (await app.statuses()).includes('available'), '1.100.0 offered');
      assert.strictEqual(await app.install(), true);
      await until(() => offered.requests.some((r) => r.endsWith('.exe')), 'package requested');
    });
  } finally { await offered.close(); }
  const older = await startUpdateServer({ version: '1.9.0', pkg, badSignature: true });
  try {
    await withApp(older.url, async (app) => {
      await until(() => older.requests.length > 0, 'feed asked');
      assert.strictEqual((await app.settle('settled')).status, 'idle');
      await sleep(500);
      assert.deepStrictEqual(older.requests.filter((r) => r.endsWith('.exe')), []);
      assert.ok(!(await app.statuses()).some((x) => ['available', 'downloading', 'ready', 'error'].includes(x)));
    });
  } finally { await older.close(); }
});
