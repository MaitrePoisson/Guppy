// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('http');
const path = require('node:path');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

test('the inspector shell: header, tabs, empty and refused states, dock, native button and Escape', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', request.url.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8');
    response.end(request.url.endsWith('.json') ? '{"ok":true}' : '<title>Shell</title><h1>shell</h1>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Shell' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url() === `${origin}/`), 'web page');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    const text = (selector) => panel.locator(selector).innerText();
    const visible = (selector) => panel.locator(selector).isVisible();
    const shown = () => panel.evaluate(() => ({ view: document.querySelector('[role=tab][aria-selected=true]').dataset.view, focus: document.activeElement.id, panels: [...document.querySelectorAll('[role=tabpanel]')].filter((p) => !p.hidden).map((p) => p.id) }));
    const snapshot = () => panel.evaluate(() => window.guppyDevtools.snapshot());

    assert.equal(await panel.evaluate(() => document.querySelector('.bar').getBoundingClientRect().height), 36, 'the header is 36 px');
    assert.equal(await panel.evaluate(() => document.querySelector('[role=tablist]').getAttribute('aria-label')), 'Inspector sections');
    assert.deepEqual(await panel.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => [t.textContent.replace(/\d+$/, ''), t.tabIndex, t.getAttribute('aria-selected')])), [['Network', 0, 'true'], ['Console', -1, 'false'], ['Budget', -1, 'false']]);
    assert.deepEqual((await shown()).panels, ['panel-network']);
    assert.equal(await text('#panel-network .empty'), 'No requests yet', 'the empty state is shown with no data');
    assert.equal(await visible('#notice'), false);
    assert.equal(await visible('#tab-network .count'), false, 'no counter while empty');
    assert.equal(await text('#full'), 'Full DevTools');

    await web.evaluate(() => { console.log('one'); console.warn('two'); fetch('/x.json'); });
    await until(async () => (await text('#tab-console .count')) === '2' && Number(await text('#tab-network .count')) >= 1, 'counters follow the events');
    assert.equal(await visible('#panel-network .empty'), false, 'the empty state goes away once there are requests');

    await panel.locator('#tab-network').focus();
    await panel.keyboard.press('ArrowRight');
    await until(async () => (await shown()).view === 'console', 'ArrowRight selects Console');
    assert.equal((await shown()).focus, 'tab-console');
    assert.deepEqual((await shown()).panels, ['panel-console']);
    assert.equal((await snapshot()).view, 'console', 'the chosen tab is kept by the host');
    await panel.keyboard.press('End');
    await until(async () => (await shown()).view === 'budget', 'End selects Budget');
    await panel.keyboard.press('ArrowRight');
    await until(async () => (await shown()).view === 'network', 'ArrowRight wraps to Network');
    await panel.keyboard.press('ArrowLeft');
    await until(async () => (await shown()).view === 'budget', 'ArrowLeft wraps back');
    await panel.locator('#tab-console').click();
    await until(async () => (await snapshot()).view === 'console', 'a click selects too');

    assert.equal(await panel.getAttribute('#dock', 'aria-pressed'), 'false');
    await panel.locator('#dock').click();
    await until(async () => (await panel.getAttribute('#dock', 'aria-pressed')) === 'true', 'dock toggle pressed');
    await until(async () => (await invoke('test_devtools_stats', { window: 1 })).dock === 'right', 'host docked to the right');
    await panel.locator('#dock').click();
    await until(async () => (await invoke('test_devtools_stats', { window: 1 })).dock === 'bottom', 'docked back to the bottom');

    const shots = path.join(SHOTS_DIR, 'devtools-ui');
    fs.mkdirSync(shots, { recursive: true });
    await panel.locator('#tab-network').click();
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(500);
      await panel.screenshot({ path: path.join(shots, `shell-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await panel.locator('#full').click();
    await until(async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).some((t) => t.url.startsWith('devtools:')), 'native DevTools opened by the button');

    const home = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).find((t) => t.id === home && t.active && !t.loading), 'home tab active');
    await until(async () => (await text('#notice')) === 'Not available on Guppy pages', 'the refused state names the reason');
    assert.deepEqual(await panel.evaluate(() => [...document.querySelectorAll('[role=tabpanel]')].every((p) => p.getBoundingClientRect().width === 0)), true, 'the data panels are out of the way');
    assert.equal(await visible('#close'), true, 'the header stays');
    await sleep(500);
    await panel.screenshot({ path: path.join(shots, 'shell-refused.png') });
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), home);
    await until(async () => !(await webview('devtools-1')), 'closing the inspected guppy page closes the inspector');
    await invoke('test_devtools', { window: 1, open: false });

    await invoke('test_devtools', { window: 1, open: true });
    const second = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector reopened for Escape');
    assert.equal(await second.locator('#notice').isVisible(), false, 'a web page is not refused');
    await second.keyboard.press('Escape');
    await until(async () => !(await webview('devtools-1')), 'Escape closes the inspector');
    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);

    await invoke('test_devtools', { window: 1, open: true });
    const again = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector reopened');
    await again.locator('#close').click();
    await until(async () => !(await webview('devtools-1')), 'the close button closes the inspector');
  } finally {
    await g.close();
    server.close();
  }
});
