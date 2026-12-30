// Copyright (c) 2026 Maitre Poisson.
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

async function start() {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Overlay ${request.url.slice(1)}</title><p>text</p>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  await until(async () => (await tabs()).length === 1, 'first tab');
  await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await tabs())[0].id, `${base}/one`]);
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/two`);
  await until(async () => (await tabs()).map((t) => t.title).join() === 'Overlay one,Overlay two', 'two pages');
  const shown = (page) => g.pages().filter((p) => p.url().includes(page)).length;
  const stop = async () => { await g.close(); server.closeAllConnections(); server.close(); };
  return { g, tabs, shown, stop };
}

async function never(t, page, act) {
  for (let n = 0; n < 12; n++) {
    await act(n, n * 3);
    await sleep(600);
    await until(async () => t.shown(page) === 0, `no ${page} left after round ${n}`, 5000);
  }
}

test('a tab change while the find bar is still opening never leaves a bar behind', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    const ids = (await t.tabs()).map((tab) => tab.id);
    await never(t, 'find.html', async (n, delay) => {
      await t.g.ui.evaluate(async ([id, wait]) => {
        const opening = window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' });
        await new Promise((done) => setTimeout(done, wait));
        await window.guppy.tabs.activate(id);
        await opening;
      }, [ids[n % 2], delay]);
      await sleep(400);
      await t.g.ui.evaluate((id) => window.guppy.tabs.activate(id), ids[(n + 1) % 2]);
    });
  } finally {
    await t.stop();
  }
});

test('closing the clipboard panel while it is still opening never leaves a panel behind', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await never(t, 'clip.html', async (n, delay) => {
      await t.g.ui.evaluate(async (wait) => {
        const toggle = () => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+shift+h' });
        const opening = toggle();
        await new Promise((done) => setTimeout(done, wait));
        await Promise.all([toggle(), opening]);
      }, delay);
    });
  } finally {
    await t.stop();
  }
});

test('hiding the address suggestions while they are still opening never leaves them behind', { timeout: 240000 }, async () => {
  const t = await start();
  try {
    await never(t, 'suggest.html', async (n, delay) => {
      const rows = await t.g.ui.evaluate(async (wait) => {
        const opening = window.guppy.suggest.query('overlay', 100, 70, 600);
        await new Promise((done) => setTimeout(done, wait));
        await window.guppy.suggest.hide();
        return (await opening).length;
      }, delay);
      assert.ok(rows > 0, 'the history gives something to suggest');
    });
  } finally {
    await t.stop();
  }
});
