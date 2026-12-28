// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

test('a link given at launch opens in the active tab, and the settings say who the default is', { timeout: 180000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<title>Received</title>ok'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const link = `http://127.0.0.1:${server.address().port}/from-outside`;
  const g = await launchApp({ language: 'en', args: [link] });
  try {
    await g.page(link, 20000);
    const active = await g.ui.evaluate(() => window.guppy.tabs.list().then((l) => l.find((t) => t.active)));
    assert.equal(active.url, link);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await g.page('guppy.localhost/settings');
    await settings.locator('#default-status').filter({ hasText: 'browser' }).waitFor();
  } finally {
    await g.close();
    server.close();
  }
});
