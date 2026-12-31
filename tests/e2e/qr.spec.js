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

test('the page address shows as a QR code from the menu and the palette, and Escape closes it', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end('<title>Shared</title><p>shared</p>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}/shared`;
  const g = await launchApp({ language: 'en' });
  const invoke = (cmd, args = {}) => g.ui.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a), [cmd, args]);
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const isOpen = () => invoke('test_menu_is_open', { window: 1 });
  const overlay = () => g.pages().find((p) => p.url().includes('menu.html'));
  const card = () => until(async () => {
    const page = overlay();
    return page && (await page.locator('.code path').count().catch(() => 0)) === 1 && page;
  }, 'the card is drawn');
  const closed = () => until(async () => !(await isOpen()) && !overlay(), 'the card is closed');
  const checked = async (page) => {
    assert.equal(await page.locator('.heading').textContent(), 'Scan to open on your phone');
    assert.equal(await page.locator('.address').textContent(), address);
    assert.match(await page.locator('.code path').getAttribute('d'), /^M4 4h1v1h-1z/);
    const box = await page.locator('.code').boundingBox();
    assert.ok(box.width >= 200 && Math.abs(box.width - box.height) < 1, 'a square large enough to scan');
  };
  try {
    await until(async () => (await tabs()).length === 1, 'first tab');
    const id = (await tabs())[0].id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, address]);
    await until(async () => (await tabs())[0].title === 'Shared' && !(await tabs())[0].loading, 'the page is loaded');

    await sleep(500);
    await g.ui.evaluate(() => document.getElementById('menu').click());
    const menu = await until(async () => (await isOpen()) && overlay(), 'the menu is open');
    await until(async () => (await menu.locator('[data-id=qr]').count()) === 1, 'the entry is there');
    await menu.locator('[data-id=qr]').evaluate((button) => button.click());
    const shown = await card();
    await checked(shown);
    await g.screenshot('qr-card', shown);
    await shown.keyboard.press('Escape');
    await closed();

    await sleep(500);
    await invoke('test_shortcut', { chord: 'ctrl+k' });
    const palette = await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'the palette');
    await palette.locator('#q').fill('qr');
    await until(async () => (await palette.locator('[role=option]', { hasText: 'Show the page QR code' }).count()) === 1, 'the action is found');
    await palette.keyboard.press('Enter');
    await checked(await card());
    await invoke('test_menu_close');
    await closed();

    await g.ui.evaluate((i) => window.guppy.tabs.navigate(i, 'guppy://home'), id);
    await until(async () => (await tabs())[0].url === 'guppy://home' && !(await tabs())[0].loading, 'the home page');
    await invoke('test_menu_pick', { id: 'qr' });
    await sleep(800);
    assert.equal(await isOpen(), false, 'no card for an internal page');
  } finally {
    await g.close();
    server.close();
  }
});
