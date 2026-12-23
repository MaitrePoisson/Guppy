// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('M202-1: the permissions table fits 360 px without scrolling and keeps host names readable at 600 px', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-'));
  const sites = {};
  for (let i = 0; i < 4; i++) sites[`site${i}.example.test`] = { camera: 'allow', microphone: 'block', geolocation: 'allow', notifications: 'block' };
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify(sites));
  const g = await launchRaw({ language: 'fr', userDataDir: dir });
  try {
    const tab = (await g.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    await g.evaluate(`window.guppy.tabs.navigate(${tab.id}, 'guppy://settings')`);
    const page = await g.page('guppy.localhost/settings');
    for (let i = 0; i < 40 && !(await page.evaluate('document.querySelectorAll("#perm-body tr").length === 4')); i++) await sleep(150);
    for (const width of [360, 600]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      const m = await page.evaluate('({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, host: Math.round(document.querySelector("#perm-body th").getBoundingClientRect().height) })');
      assert.ok(m.sw <= m.cw, `${width} px: horizontal scroll ${m.sw} > ${m.cw}`);
      assert.ok(m.host < 50, `${width} px: host name wrapped into fragments (${m.host} px tall)`);
    }
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M202-2: the focus ring of a bookmarks bar item is not clipped by the bar', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ bookmarksBar: true }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([{ id: 'b1', type: 'bookmark', title: 'One', url: 'https://example.test/1', parentId: null, addedAt: 1 }]));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    await g.ui.waitForSelector('#bm-items .bm');
    await g.ui.keyboard.press('Tab');
    const ring = await g.ui.evaluate(() => {
      const item = document.querySelector('#bm-items .bm');
      item.focus();
      const style = getComputedStyle(item);
      const grow = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const r = item.getBoundingClientRect();
      const c = document.getElementById('bm-items').getBoundingClientRect();
      return { style: style.outlineStyle, top: r.top - grow - c.top, bottom: c.bottom - (r.bottom + grow), left: r.left - grow - c.left };
    });
    assert.notEqual(ring.style, 'none');
    assert.ok(ring.top >= -0.5 && ring.bottom >= -0.5 && ring.left >= -0.5, `focus ring clipped by the bar: ${JSON.stringify(ring)}`);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
