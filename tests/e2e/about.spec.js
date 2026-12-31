// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { launchApp } = require('../helpers/launch');
const { version } = require('../../package.json');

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

test('the about page shows the version, the creator, every shortcut, the guide and the release notes, in both languages', { timeout: 240000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).length === 1, 'first tab');
    await g.ui.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://about'), (await tabs())[0].id);
    const page = await g.page('guppy.localhost/about');
    await until(async () => (await page.locator('#version').textContent()) === version, 'the version');
    await until(async () => (await tabs())[0].title === 'About Guppy', 'the tab title');
    assert.match(await page.locator('.about-facts').textContent(), /Maitre Poisson/);
    assert.equal(await page.locator('#created').textContent(), 'December 15, 2026');
    assert.equal(await page.locator('.about-keys').count(), 4);
    assert.equal(await page.locator('.about-keys tbody tr').count(), 33);
    assert.equal(await page.locator('.about-keys tr', { hasText: 'Floating video' }).locator('kbd').textContent(), 'Alt+P');
    assert.equal(await page.locator('.about-card').count(), 12);
    assert.ok(await page.locator('.about-release').count() > 40);
    assert.equal(await page.locator('.about-release[open]').count(), 1);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'nothing overflows sideways');
    await g.screenshot('about-top', page);
    await page.locator('h2').nth(1).scrollIntoViewIfNeeded();
    await g.screenshot('about-guide', page);

    await g.ui.evaluate(() => window.guppy.settings.set({ language: 'fr' }));
    await until(async () => (await page.locator('#created').textContent()) === '15 d\u00e9cembre 2026', 'the page follows the language');
    assert.equal(await page.locator('h2').first().textContent(), 'Raccourcis clavier');
    assert.equal(await page.locator('.about-keys tr', { hasText: 'Vid\u00e9o flottante' }).locator('kbd').textContent(), 'Alt+P');
    assert.match(await page.locator('#license').getAttribute('href'), /LICENSE\.fr$/);
    await g.screenshot('about-fr', page);
  } finally {
    await g.close();
  }
});
