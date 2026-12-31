// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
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

test('a pinned tab stays on the left, survives closing shortcuts and comes back after a restart', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${request.url.slice(1)}</title><p>text</p>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-pin-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  const invoke = (cmd, args) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a), [cmd, args]);
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const titles = async () => (await tabs()).map((t) => `${t.pinned ? '*' : ''}${t.title}`).join();
  const shows = (wanted) => until(async () => (await titles()) === wanted, `tabs ${wanted}`);
  const element = (id) => g.ui.locator(`.tab[data-id="${id}"]`);
  const choose = async (id, entry) => {
    await g.ui.evaluate((tab) => window.guppy.tabs.menu(tab, 100, 20), id);
    await until(async () => (await invoke('test_context_menu'))?.entries?.some((e) => e.id === entry), `the entry ${entry}`);
    assert.equal(await invoke('test_context_pick', { id: entry }), true);
  };
  try {
    await until(async () => (await tabs()).length === 1, 'first tab');
    await invoke('test_context_menu');
    await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await tabs())[0].id, `${base}/one`]);
    for (const name of ['two', 'three']) await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/${name}`);
    await shows('Page one,Page two,Page three');
    const [one, two, three] = (await tabs()).map((t) => t.id);

    await choose(three, 'tab.pin');
    await shows('*Page three,Page one,Page two');
    assert.equal(await element(three).locator('.close').isVisible(), false, 'no close button');
    assert.equal(await element(three).locator('.title').isVisible(), false, 'no title');
    assert.ok((await element(three).boundingBox()).width < 70, 'only as wide as its icon');

    await g.ui.evaluate((id) => window.guppy.tabs.move(id, 0), two);
    await shows('*Page three,Page two,Page one');
    await g.ui.evaluate((id) => window.guppy.tabs.move(id, 2), three);
    await shows('*Page three,Page two,Page one');

    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), three);
    await invoke('test_shortcut', { chord: 'ctrl+w' });
    await element(three).click({ button: 'middle' });
    await sleep(600);
    await shows('*Page three,Page two,Page one');

    await choose(one, 'tab.closeOthers');
    await shows('*Page three,Page one');

    await sleep(1500);
    await g.close();
    g = await launchApp({ userDataDir: dir, language: 'en' });
    await shows('*Page three,Page one');

    const pinned = (await tabs())[0].id;
    await choose(pinned, 'tab.pin');
    await shows('Page three,Page one');
    assert.equal(await element(pinned).locator('.title').isVisible(), true);
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
