// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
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

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const TRY = (command) => `window.__TAURI_INTERNALS__ ? window.__TAURI_INTERNALS__.invoke(${JSON.stringify(command)}, {}).then(() => 'ok', () => 'refused') : 'no-bridge'`;
const FRAME = ['frame_minimize', 'frame_toggle_maximize', 'frame_close', 'frame_start_drag', 'frame_state'];

test('frame commands act on the calling window only, close takes the normal path, a web page is refused', { timeout: 180000 }, async () => {
  const srv = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!doctype html><title>Web page</title><h1>x</h1>');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const state = (window) => invokeIn(g.ui, 'test_state', window ? { window } : {});
    const labels = async () => (await state()).webviews.map((w) => w.label);
    const uiPage = async (id) => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
      }
      return null;
    };
    const frame = (page) => page.evaluate(() => window.guppy.frame.state());

    assert.equal(await invokeIn(g.ui, 'test_shortcut', { chord: 'ctrl+n', window: 1 }), true);
    const b = await until(() => uiPage(2), 'window 2 interface');
    assert.deepEqual(await frame(g.ui), { maximized: false, fullscreen: false });
    assert.deepEqual(await frame(b), { maximized: false, fullscreen: false });

    await b.evaluate(() => {
      window.__states = [];
      window.guppy.frame.onState((s) => window.__states.push(s.maximized));
    });
    await b.evaluate(() => window.guppy.frame.toggleMaximize());
    await until(async () => (await frame(b)).maximized, 'window 2 maximized');
    await until(() => b.evaluate(() => window.__states.includes(true)), 'window:state tells the maximized window');
    assert.deepEqual(await frame(g.ui), { maximized: false, fullscreen: false }, 'window 1 did not follow');
    assert.equal((await state()).outer.width < (await state('win-2')).outer.width, true, 'only window 2 grew');
    await b.evaluate(() => window.guppy.frame.toggleMaximize());
    await until(async () => !(await frame(b)).maximized, 'window 2 restored');
    await until(() => b.evaluate(() => window.__states.at(-1) === false), 'window:state tells the restored window');

    await b.evaluate(() => window.guppy.frame.minimize());
    assert.deepEqual(await frame(g.ui), { maximized: false, fullscreen: false });
    assert.ok((await labels()).includes('ui-1'), 'window 1 untouched by the minimize of window 2');
    await invokeIn(g.ui, 'test_window', { action: 'unmaximize', window: 'win-2' });

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/');
    const web = await g.page(`${base}/`);
    const home = await g.page('guppy.localhost/home');
    for (const command of FRAME) {
      assert.equal(await web.evaluate(TRY(command)), 'refused', `web page ${command}`);
      assert.equal(await home.evaluate(TRY(command)), 'refused', `guppy page ${command}`);
    }
    assert.ok((await labels()).includes('ui-2'), 'no window closed by a refused call');

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 3);
    const secret = await until(() => uiPage(3), 'private window interface');
    assert.equal((await state('win-3')).private, true);
    await secret.evaluate(() => window.guppy.frame.close()).catch(() => {});
    await until(async () => !(await labels()).includes('ui-3'), 'the private window is gone');
    assert.ok((await labels()).includes('ui-1') && (await labels()).includes('ui-2'), 'the other windows stay');

    await b.evaluate(() => window.guppy.frame.close()).catch(() => {});
    await until(async () => !(await labels()).includes('ui-2'), 'window 2 closed by frame.close');
    assert.ok((await labels()).includes('ui-1'));
    assert.deepEqual(await frame(g.ui), { maximized: false, fullscreen: false });
  } finally {
    await g.close();
    srv.close();
  }
});
