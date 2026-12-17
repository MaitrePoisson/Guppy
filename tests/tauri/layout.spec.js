const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { launchApp, ROOT } = require('../helpers/tauri-launch');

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

test('layout at 600x400: toolbar without overflow, omnibox visible, tabs without overlap', { timeout: 150000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const win = g.ui;
    const tab = win.locator('#tabs .tab');
    const fixture = (name) => pathToFileURL(path.join(ROOT, 'tests', 'fixtures', name)).href;
    await until(async () => (await tab.count()) === 1, 'initial tab');
    await win.evaluate((u) => window.guppy.tabs.create(u), fixture('page-a.html'));
    await until(async () => (await tab.count()) === 2, 'second tab');
    await g.screenshot('tauri-m91-two-tabs');

    await win.evaluate(() => window.__TAURI__.core.invoke('test_window', { action: 'size', width: 600, height: 400 }));
    for (let i = 0; i < 8; i++) await win.evaluate((u) => window.guppy.tabs.create(u), fixture(i % 2 ? 'page-b.html' : 'page-a.html'));
    await until(async () => (await tab.count()) === 10, '10 tabs');
    await until(async () => (await win.evaluate(() => innerWidth)) <= 620, 'window narrowed');
    await sleep(400);

    const m = await win.evaluate(() => {
      const r = (e) => e.getBoundingClientRect();
      const tb = document.getElementById('toolbar');
      const bar = document.getElementById('tabbar');
      const omni = r(document.getElementById('omnibox'));
      const nt = r(document.getElementById('newtab'));
      return {
        toolbar: [tb.scrollWidth, tb.clientWidth],
        tabbar: [bar.scrollWidth, bar.clientWidth],
        omni: { w: omni.width, left: omni.left, right: omni.right },
        tabs: [...document.querySelectorAll('#tabs .tab')].map((t) => { const b = r(t); return { l: b.left, r: b.right, w: b.width }; }),
        newtab: { l: nt.left, r: nt.right },
        width: innerWidth,
      };
    });
    assert.ok(m.toolbar[0] <= m.toolbar[1], 'toolbar: ' + m.toolbar);
    assert.ok(m.tabbar[0] <= m.tabbar[1], 'tab bar: ' + m.tabbar);
    assert.ok(m.omni.w >= 150 && m.omni.left >= 0 && m.omni.right <= m.width, 'omnibox visible: ' + JSON.stringify(m.omni));
    for (let i = 1; i < m.tabs.length; i++) assert.ok(m.tabs[i].l >= m.tabs[i - 1].r - 0.5, `tabs ${i - 1}/${i} overlap`);
    assert.ok(m.tabs.every((t) => t.w >= 48 && t.w < 220), 'shrunk tabs: ' + m.tabs.map((t) => Math.round(t.w)));
    assert.ok(m.tabs[m.tabs.length - 1].r <= m.newtab.l + 0.5 && m.newtab.r <= m.width, '"+" visible, after the tabs');
    await g.screenshot('tauri-m91-many-tabs');
    const [, minX, minY, dpi] = execFileSync('powershell', ['-NoProfile', '-File', path.join(ROOT, 'tests', 'helpers', 'min-track-size.ps1')], { encoding: 'utf8' }).match(/MIN (\d+) x (\d+) dpi (\d+)/).map(Number);
    const scale = dpi / 96;
    assert.ok(minX >= 600 * scale && minX < 640 * scale, `native minimum width ${minX} px is 600 logical px (scale ${scale})`);
    assert.ok(minY >= 400 * scale && minY < 460 * scale, `native minimum height ${minY} px is 400 logical px`);
  } finally {
    await g.close();
  }
});
