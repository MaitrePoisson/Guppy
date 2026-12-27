// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { launchApp } = require('../helpers/launch');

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

test('the inspector webview is created on open, refused on an internal page, and destroyed on close, tab close and window close', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html; charset=utf-8'); response.end('<title>Subject</title><h1>subject</h1>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const targets = async () => (await (await fetch(`http://127.0.0.1:${g.port}/json/list`)).json()).filter((t) => t.url.includes('/devtools/devtools.html'));
    const webview = async (label) => (await invoke('test_state')).webviews.find((w) => w.label === label);
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    const subject = await until(async () => (await tabs()).find((t) => t.title === 'Subject' && !t.loading), 'subject page');

    assert.equal(await webview('devtools-1'), undefined);
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: subject.id, refused: null, dock: 'bottom' });
    const bar = await until(() => webview('devtools-1'), 'inspector webview');
    const site = await webview('tab-' + subject.id);
    assert.ok(bar.height > 0 && bar.width > 0 && bar.y >= site.y, 'laid out inside the page area');
    await until(async () => (await targets()).length === 1, 'inspector target listed by CDP');
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: subject.id, refused: null, dock: 'bottom' }, 'opening twice is a no-op');
    assert.equal((await targets()).length, 1);

    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);
    await until(async () => (await targets()).length === 0 && !(await webview('devtools-1')), 'inspector destroyed');

    const home = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await until(async () => (await tabs()).find((t) => t.id === home && t.active && !t.loading), 'home tab active');
    assert.deepEqual(await invoke('test_devtools', { window: 1, open: true }), { open: true, tab: home, refused: 'internal', dock: 'bottom' });
    await until(async () => (await targets()).length === 1, 'refusal is shown in a panel');
    await g.ui.evaluate((id) => window.guppy.tabs.close(id), home);
    await until(async () => (await targets()).length === 0 && !(await webview('devtools-1')), 'closing the inspected tab destroys the inspector');
    assert.equal((await invoke('test_devtools', { window: 1, open: false })).open, false);

    await invoke('test_menu_pick', { id: 'newWindow', window: 1 });
    await until(async () => (await invoke('test_state')).windows.includes('win-2'), 'window 2');
    const second = await until(async () => (await invoke('test_devtools', { window: 2, open: true })).open && (await webview('devtools-2')), 'inspector of window 2');
    assert.ok(second);
    await invoke('test_close_window', { label: 'win-2' });
    await until(async () => !(await invoke('test_state')).windows.includes('win-2') && !(await webview('devtools-2')), 'window 2 and its inspector gone');
    assert.equal((await invoke('test_devtools', { window: 1, open: true })).refused, null);
  } finally {
    await g.close();
    server.close();
  }
});
