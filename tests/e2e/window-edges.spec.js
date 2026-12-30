// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { launchApp, ROOT } = require('../helpers/launch');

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

const HT = { left: 10, right: 11, top: 12, topLeft: 13, topRight: 14, bottom: 15, bottomLeft: 16, bottomRight: 17 };
const WS = { maximizeBox: 0x10000, minimizeBox: 0x20000, sizeBox: 0x40000, sysMenu: 0x80000 };

const edges = (g, inside) => {
  const r = spawnSync('powershell', ['-NoProfile', '-File', path.join(ROOT, 'tests', 'helpers', 'window-edges.ps1'), '-ProcessId', String(g.pid), '-Inside', String(inside)], { encoding: 'utf8' });
  return JSON.parse(r.stdout);
};
const codes = (probe, names) => Object.fromEntries(names.map((n) => [n, probe.hits[n].code]));
const state = (g) => g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'));
const frame = (g) => g.ui.evaluate(() => window.__TAURI__.core.invoke('frame_state'));

test('the borderless window resizes by every edge and corner, the top one from the tab bar', { timeout: 180000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    for (const inside of [-6, -2, 0]) {
      const probe = edges(g, inside);
      const names = inside === 0 ? Object.keys(HT) : ['left', 'right', 'bottom', 'bottomLeft', 'bottomRight'];
      assert.deepEqual(codes(probe, names), Object.fromEntries(names.map((n) => [n, HT[n]])), `${inside} px from the edge: the system gives the resize cursor on every side ${JSON.stringify(probe)}`);
      assert.equal(probe.hits.center.code, 1, 'the middle of the window is client area');
    }
    const { style } = edges(g, 0);
    for (const [name, bit] of Object.entries(WS)) assert.ok(style & bit, `window style keeps ${name} (snap with Win+arrows needs it)`);

    const w = await g.ui.evaluate(() => innerWidth);
    const pressed = await g.ui.evaluate(() => { window.__edges = []; window.guppy.frame.startDrag = (edge) => { window.__edges.push(edge); }; return true; });
    assert.ok(pressed);
    const spots = { NorthWest: [2, 2], North: [w / 2, 2], West: [2, 50], East: [w - 3, 50] };
    const cursors = { NorthWest: 'nwse-resize', North: 'ns-resize', West: 'ew-resize', East: 'ew-resize' };
    for (const [edge, [x, y]] of Object.entries(spots)) {
      assert.equal(await g.ui.evaluate(([px, py]) => { const el = document.elementFromPoint(px, py); return el.dataset.edge + ' ' + getComputedStyle(el).cursor; }, [x, y]), `${edge} ${cursors[edge]}`, `2 px from the edge at ${x},${y}`);
      await g.ui.mouse.move(x, y);
      await g.ui.mouse.down();
      await g.ui.mouse.up();
    }
    assert.deepEqual(await g.ui.evaluate(() => window.__edges), Object.keys(spots), 'a press on each strip asks for its own direction');
    assert.equal(await g.ui.evaluate((px) => document.elementFromPoint(px, 1).closest('#win-close')?.id, w - 1), 'win-close', 'the top right corner belongs to the cross, not to a resize strip');
    await g.ui.evaluate(() => { window.__edges.length = 0; });
    const tab = await g.ui.evaluate(() => { const r = document.querySelector('#tabs .tab').getBoundingClientRect(); return [r.left + r.width / 2, r.top + 4]; });
    await g.ui.mouse.click(tab[0], tab[1]);
    assert.deepEqual(await g.ui.evaluate(() => window.__edges), [], 'the tabs below the strip are not captured');
    assert.match(await g.ui.evaluate(() => window.__TAURI__.core.invoke('frame_start_drag', { edge: 'Up' }).then(() => 'ok', (e) => String(e))), /unknown variant|Up/, 'an unknown edge is refused');
  } finally {
    await g.close();
  }
});

test('maximized, the window fits the work area and hides the strips; restoring and the minimum size keep the geometry', { timeout: 180000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const before = await state(g);
    const call = (a, extra = {}) => g.ui.evaluate(([action, more]) => window.__TAURI__.core.invoke('test_window', { action, ...more }), [a, extra]);

    await call('maximize');
    await until(async () => (await frame(g)).maximized, 'maximized');
    const max = await until(async () => { const s = await state(g); return s.mainSize.width === s.work.width && s; }, 'the client area is the work area');
    const probe = edges(g, 2);
    assert.deepEqual([probe.client.x, probe.client.y, probe.client.w, probe.client.h], [max.work.x, max.work.y, max.work.width, max.work.height], 'maximized, the window is exactly the work area (taskbar stays visible)');
    assert.equal(await g.ui.evaluate(() => getComputedStyle(document.querySelector('.resize-edge')).display), 'none', 'no resize strip while maximized');

    await call('unmaximize');
    await until(async () => !(await frame(g)).maximized, 'restored');
    const back = await until(async () => { const s = await state(g); return s.mainSize.width === before.mainSize.width && s; }, 'the size comes back');
    assert.deepEqual(back.outer, before.outer, 'restoring gives the same place and size');
    assert.equal(await g.ui.evaluate(() => getComputedStyle(document.querySelector('.resize-edge')).display), 'block');

    const { minTrack } = probe;
    assert.ok(minTrack.w >= Math.floor(600 * before.scale) && minTrack.h >= Math.floor(400 * before.scale), `dragging cannot go under 600 x 400, the system minimum is ${JSON.stringify(minTrack)}`);
    assert.ok(minTrack.w <= Math.ceil(600 * before.scale) + 24 * before.scale && minTrack.h <= Math.ceil(400 * before.scale) + 24 * before.scale, `and not much above it: ${JSON.stringify(minTrack)}`);
  } finally {
    await g.close();
  }
});

test('F11 keeps the tab bar and its buttons and removes the resize strips; leaving brings them back', { timeout: 180000 }, async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const call = (a) => g.ui.evaluate((action) => window.__TAURI__.core.invoke('test_window', { action }), a);
    const before = await state(g);
    await call('fullscreen');
    const full = await until(async () => { const s = await state(g); return s.fullscreen && s; }, 'full screen');
    const ui = full.webviews.find((v) => v.label === 'ui-1');
    assert.equal(ui.visible, true, 'the tab bar stays');
    assert.equal(await g.ui.evaluate(() => ['win-minimize', 'win-maximize', 'win-close'].every((id) => document.getElementById(id).getBoundingClientRect().width > 0)), true, 'the buttons stay');
    await until(() => g.ui.evaluate(() => getComputedStyle(document.querySelector('.resize-edge')).display === 'none'), 'strips hidden in full screen');
    await call('windowed');
    await until(async () => !(await state(g)).fullscreen, 'windowed');
    await until(() => g.ui.evaluate(() => getComputedStyle(document.querySelector('.resize-edge')).display === 'block'), 'strips back');
    const after = await state(g);
    assert.deepEqual(after.mainSize, before.mainSize, 'the size is the one from before');
  } finally {
    await g.close();
  }
});
