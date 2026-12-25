// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('closing the tab that holds an HTML fullscreen gives the window and the tab bar back', { timeout: 200000 }, async () => {
  const server = http.createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<!doctype html><title>Video</title><body><video id="v" controls width="300" height="200"></video><button id="go" onclick="v.requestFullscreen()">Fullscreen</button></body>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const g = await launchApp({ language: 'en' });
  try {
    const state = () => g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'));
    const webview = async (label) => (await state()).webviews.find((w) => w.label === label);
    const list = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await list()).length === 1, 'initial tab');
    const home = (await list())[0];
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    const video = await until(async () => (await list()).find((t) => t.title === 'Video' && !t.loading), 'video tab');
    const page = await g.page(url);
    await page.click('#go');
    await until(async () => (await state()).fullscreen && !(await webview('ui-1')).visible, 'the page is fullscreen without the tab bar');

    await g.ui.evaluate((id) => window.guppy.tabs.close(id), video.id);
    await until(async () => (await list()).length === 1, 'the fullscreen tab is closed');
    await until(async () => {
      const s = await state();
      const shown = s.webviews.find((w) => w.label === `tab-${home.id}`);
      return !s.fullscreen && (await webview('ui-1')).visible && shown && shown.y > 0;
    }, 'the window leaves fullscreen and the tab bar is back above the remaining page');
  } finally {
    await g.close();
    server.close();
  }
});
