// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + label);
    await sleep(100);
  }
}

const themeOf = (page) => page.evaluate(() => document.documentElement.dataset.theme);

test('theme: settings_set changes data-theme live on the interface and on an open internal page, and a restart keeps it', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-e2e-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    assert.equal(await themeOf(g.ui), 'dark');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    await until(async () => (await themeOf(page)) === 'dark', 'dark settings page');

    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'light' }));
    await until(async () => (await themeOf(g.ui)) === 'light', 'interface turns light');
    await until(async () => (await themeOf(page)) === 'light', 'settings page turns light');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).theme, 'light');

    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { window.__themeAtDcl = document.documentElement.dataset.theme; }));
    await page.reload();
    await until(async () => (await page.evaluate(() => window.__themeAtDcl)) === 'light', 'theme at DOMContentLoaded');
    await g.close();

    g = await launchApp({ userDataDir: dir, language: 'en' });
    assert.equal(await themeOf(g.ui), 'light');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const history = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/history')), 'history page');
    await until(async () => (await themeOf(history)) === 'light', 'a new internal page opens light');
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await until(async () => (await themeOf(g.ui)) === 'dark' && (await themeOf(history)) === 'dark', 'back to dark');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
