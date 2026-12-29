// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(100);
  }
}

function fakeChrome(base) {
  const profile = path.join(base, 'Google', 'Chrome', 'User Data', 'Default');
  fs.mkdirSync(profile, { recursive: true });
  const url = (name) => ({ type: 'url', name, url: `https://${name.toLowerCase()}.example/`, date_added: '13300000000000000' });
  fs.writeFileSync(path.join(profile, 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [url('Reef')] }, other: { type: 'folder', name: 'Other', children: [url('Kelp')] } } }));
  const database = new DatabaseSync(path.join(profile, 'History'));
  database.exec("CREATE TABLE urls (url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER); INSERT INTO urls VALUES ('https://tide.example/', 'Tide', 13300000000000000, 0)");
  database.close();
}

test('one click brings the bookmarks and the history of Chrome, from the settings and the setup', { timeout: 180000 }, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-browsers-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-import-profile-'));
  fakeChrome(base);
  const g = await launchApp({ userDataDir: dir, language: 'en', env: { GUPPY_E2E_BROWSERS: base } });
  try {
    const read = (file) => fs.readFileSync(path.join(dir, file), 'utf8');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await g.page('guppy.localhost/settings');
    const button = settings.locator('#import-browsers button');
    await until(async () => (await button.count()) === 1, 'Chrome is found');
    assert.equal(await button.textContent(), 'Google Chrome');
    await button.click();
    await until(async () => (await settings.locator('#import-result').textContent()) === 'Added: 2 bookmarks and 1 history entries.', 'imported');
    assert.match(read('bookmarks.json'), /reef\.example/);
    assert.match(read('bookmarks.json'), /kelp\.example/);
    assert.match(read('history.json'), /tide\.example/);
    await settings.locator('#import-card').scrollIntoViewIfNeeded();
    await g.screenshot('browser-import', settings);

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://welcome'));
    const welcome = await g.page('guppy.localhost/welcome');
    const tile = welcome.locator('#import-browsers button');
    await until(async () => (await tile.count()) === 1, 'the setup offers Chrome');
    await tile.evaluate((node) => node.click());
    await until(async () => (await welcome.locator('#import-status').textContent()) === 'Added: 0 bookmarks and 0 history entries.', 'nothing twice');
  } finally {
    await g.close();
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
