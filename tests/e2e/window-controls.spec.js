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
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const invokeIn = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const uiPage = async (g, id) => {
  for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
    if ((await invokeIn(page, 'window_id').catch(() => null)) === id) return page;
  }
  return null;
};

const SHADOW = (s) => Math.ceil(24 * (s.scale || 1));
const assertNoFrame = (s, label) => {
  const extra = { width: s.outer.width - s.mainSize.width, height: s.outer.height - s.mainSize.height };
  assert.ok(extra.width >= 0 && extra.width <= SHADOW(s) && extra.height >= 0 && extra.height <= SHADOW(s), `${label}: only the shadow separates outer and inner size, got ${JSON.stringify(extra)}`);
};

const MEASURE = () => {
  const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  return {
    width: window.innerWidth,
    tabbar: box('#tabbar'),
    newtab: box('#newtab'),
    badge: document.getElementById('private-badge').hidden ? null : box('#private-badge'),
    drag: box('#drag-zone'),
    min: box('#win-minimize'),
    max: box('#win-maximize'),
    close: box('#win-close'),
    labels: ['#win-minimize', '#win-maximize', '#win-close'].map((s) => document.querySelector(s).ariaLabel),
    maxIcon: document.querySelector('#win-maximize use').getAttribute('href').split('#')[1],
  };
};

const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1, `${label}: ${a} vs ${b}`);

function assertLayout(m, label) {
  assert.equal(m.tabbar.top, 0, `${label}: the tab bar starts at the top of the window`);
  assert.equal(m.tabbar.left, 0);
  near(m.tabbar.width, m.width, `${label}: bar width`);
  near(m.close.right, m.width, `${label}: the cross is the rightmost control`);
  near(m.max.right, m.close.left, 'max/close');
  near(m.min.right, m.max.left, 'min/max');
  for (const b of [m.min, m.max, m.close]) {
    assert.equal(b.top, 0, `${label}: the buttons touch the top`);
    assert.ok(b.height >= m.tabbar.height - 1, `${label}: the buttons fill the bar`);
  }
  assert.ok(m.drag.width >= 48, `${label}: drag zone is ${m.drag.width}px wide`);
  assert.ok(m.drag.left >= m.newtab.right, `${label}: the drag zone comes after +`);
  if (m.badge) assert.ok(m.drag.left >= m.badge.right, `${label}: the drag zone comes after the Private label`);
  assert.ok(m.drag.right <= m.min.left);
}

test('the tab bar replaces the title bar with minimize, maximize and close buttons', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-controls-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'dark', themeChosen: true }));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const state = await invokeIn(g.ui, 'test_state');
    assertNoFrame(state, 'normal');

    const m = await g.ui.evaluate(MEASURE);
    assertLayout(m, 'normal');
    assert.deepEqual(m.labels, ['Minimize', 'Maximize', 'Close window']);
    assert.equal(m.maxIcon, 'i-maximize');
    assert.equal(await g.ui.evaluate(() => [...document.querySelectorAll('#window-controls button')].every((b) => b.tabIndex >= 0 && b.tagName === 'BUTTON')), true, 'real buttons, reachable by keyboard');

    assert.deepEqual(await g.ui.evaluate(() => [...document.querySelectorAll('#tabbar button')].slice(-4).map((b) => b.id)), ['newtab', 'win-minimize', 'win-maximize', 'win-close'], 'tab order follows the screen order');
    assert.equal(await g.ui.evaluate(() => { const b = document.getElementById('win-close'); b.focus(); return document.activeElement === b && b.matches(':focus-visible'); }), true, 'the cross takes the keyboard focus');

    await g.ui.mouse.move(m.close.left + 20, 15);
    const red = await until(() => g.ui.evaluate(() => { const c = getComputedStyle(document.getElementById('win-close')).backgroundColor; return c === getComputedStyle(document.documentElement).getPropertyValue('--gp-danger-bg') || c === 'rgb(179, 38, 30)' ? c : ''; }), 'the cross turns red on hover');
    assert.equal(red, 'rgb(179, 38, 30)');
    await g.ui.mouse.move(m.min.left + 20, 15);
    assert.notEqual(await g.ui.evaluate(() => getComputedStyle(document.getElementById('win-minimize')).backgroundColor), 'rgb(179, 38, 30)', 'minimize does not turn red');

    await g.ui.evaluate(() => {
      const tabs = document.getElementById('tabs');
      for (let i = 0; i < 60; i++) tabs.append(Object.assign(document.createElement('div'), { className: 'tab', textContent: 'tab ' + i }));
    });
    const crowded = await g.ui.evaluate(MEASURE);
    assertLayout(crowded, 'crowded');
    assert.ok(crowded.drag.width >= 48);
    await g.ui.evaluate(() => { document.getElementById('tabs').scrollLeft = 99999; });
    assertLayout(await g.ui.evaluate(MEASURE), 'crowded and scrolled');
    await g.ui.evaluate(() => document.querySelectorAll('#tabs > .tab:not([draggable])').forEach((t) => t.remove()));

    const x = Math.round(m.drag.left + m.drag.width / 2);
    await g.ui.evaluate(() => { window.__drags = 0; window.guppy.frame.startDrag = () => { window.__drags++; }; });
    await g.ui.mouse.click(x, 15);
    assert.equal(await g.ui.evaluate(() => window.__drags), 1, 'one press on the empty zone starts a drag');
    await g.ui.mouse.click(x, 15, { clickCount: 2 });
    await until(async () => (await invokeIn(g.ui, 'frame_state')).maximized, 'double click maximizes');
    await until(async () => (await g.ui.evaluate(MEASURE)).maxIcon === 'i-restore', 'the button shows restore');
    assert.equal((await g.ui.evaluate(MEASURE)).labels[1], 'Restore');
    assertLayout(await g.ui.evaluate(MEASURE), 'maximized');
    await g.ui.mouse.click(x, 15, { clickCount: 2 });
    await until(async () => !(await invokeIn(g.ui, 'frame_state')).maximized, 'double click restores');
    await until(async () => (await g.ui.evaluate(MEASURE)).maxIcon === 'i-maximize', 'the button shows maximize again');

    await g.ui.click('#win-maximize');
    await until(async () => (await invokeIn(g.ui, 'frame_state')).maximized, 'the button maximizes');
    await g.ui.click('#win-maximize');
    await until(async () => !(await invokeIn(g.ui, 'frame_state')).maximized, 'the button restores');

    await g.ui.emulateMedia({ forcedColors: 'active' });
    await g.ui.mouse.move(m.min.left + 20, 15);
    await until(() => g.ui.evaluate(() => getComputedStyle(document.getElementById('win-minimize')).backgroundColor !== 'rgba(0, 0, 0, 0)'), 'forced colors: hover is visible');
    await g.ui.emulateMedia({ forcedColors: 'none' });
    await g.ui.mouse.move(400, 300);
    await sleep(200);
    await g.screenshot('window-controls-dark');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('light theme in French and a private window keep the controls and the Private label', { timeout: 180000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-controls-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'light', themeChosen: true }));
  const g = await launchApp({ userDataDir: dir, language: 'fr' });
  try {
    const m = await g.ui.evaluate(MEASURE);
    assertLayout(m, 'light');
    assert.deepEqual(m.labels, ['R\u00e9duire', 'Agrandir', 'Fermer la fen\u00eatre']);
    await g.screenshot('window-controls-light');

    assert.equal(await invokeIn(g.ui, 'test_private_window'), 2);
    const secret = await until(() => uiPage(g, 2), 'private window interface');
    await until(() => secret.evaluate(() => !document.getElementById('private-badge').hidden), 'the Private label shows');
    const p = await secret.evaluate(MEASURE);
    assertLayout(p, 'private');
    assert.ok(p.badge.right <= p.drag.left);
    assert.deepEqual(p.labels, ['R\u00e9duire', 'Agrandir', 'Fermer la fen\u00eatre']);
    const outer = await invokeIn(g.ui, 'test_state', { window: 'win-2' });
    assertNoFrame(outer, 'private');
    await g.screenshot('window-controls-private', secret);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
