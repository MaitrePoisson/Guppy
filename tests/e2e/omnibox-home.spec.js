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

test('the address bar stays empty on the home page and keeps working', { timeout: 180000 }, async () => {
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html').end('<!doctype html><title>Typed</title><body>Typed</body>'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const typed = `http://127.0.0.1:${server.address().port}/`;
  const g = await launchApp({ language: 'en' });
  try {
    const ui = g.ui;
    const box = ui.locator('#omnibox');
    const tabs = () => ui.evaluate(() => window.guppy.tabs.list());
    const value = () => box.inputValue();
    await until(async () => (await tabs()).some((t) => t.active && t.url === 'guppy://home'), 'home page loaded');
    await until(async () => (await value()) === '', 'address bar empty on home');
    assert.equal(await box.getAttribute('placeholder'), null);
    assert.equal((await tabs()).find((t) => t.active).url, 'guppy://home');

    await ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    await until(async () => (await value()) === 'guppy://settings', 'internal page keeps its address');
    await ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).filter((t) => t.url === 'guppy://home').length === 2 && (await value()) === '', 'second home tab empty');

    await ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+l' }));
    await until(() => ui.evaluate(() => document.activeElement.id === 'omnibox'), 'Ctrl+L focuses the empty field');
    assert.equal(await value(), '');
    await box.fill('draft');
    await box.press('Escape');
    assert.equal(await value(), '');
    await box.fill('draft');
    await ui.evaluate(() => document.activeElement.blur());
    await until(async () => (await value()) === '', 'blur restores the empty field');

    await box.click();
    await box.fill(typed);
    await box.press('Enter');
    await until(async () => (await value()) === typed, 'typed address navigates and is shown');
  } finally {
    await g.close();
    server.close();
  }
});
