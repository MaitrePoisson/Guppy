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
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out: ${label}`);
    await sleep(100);
  }
}

test('clear browsing data: the last hour keeps older visits, cookies go, and the button asks twice', { timeout: 180000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<title>Jar</title>ok'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-clear-'));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([{ id: 'old', url: 'https://old.example/', title: 'Old', visitedAt: Date.now() - 3 * 86400000 }]));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const urls = () => JSON.parse(fs.readFileSync(path.join(dir, 'history.json'), 'utf8')).map((e) => e.url);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base);
    const web = await g.page(base);
    await web.evaluate(() => { document.cookie = 'reef=1; max-age=3600'; localStorage.setItem('reef', '1'); });
    await until(() => urls().includes(base), 'the visit is recorded');

    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await g.page('guppy.localhost/settings');
    const button = settings.locator('#data-clear');
    await settings.selectOption('#data-period', 'hour');
    await button.click();
    assert.ok(urls().includes(base), 'one click only arms the button');
    await button.click();
    await until(async () => (await settings.locator('#status').textContent()) === 'Browsing data cleared.', 'cleared');
    assert.deepEqual(urls().filter((u) => !u.startsWith('guppy:')), ['https://old.example/']);
    assert.deepEqual(await web.evaluate(() => [document.cookie, localStorage.getItem('reef')]), ['', null]);
    await settings.locator('#data').scrollIntoViewIfNeeded();
    await g.screenshot('clear-data', settings);
  } finally {
    await g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
