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
    assert.equal(await text('#panel-network p.empty:first-of-type'), 'Reload the page to capture its requests', 'the empty state is shown with no data');
    assert.equal(await visible('#notice'), false);
    assert.equal(await visible('#tab-network .count'), false, 'no counter while empty');
    assert.equal(await text('#full'), 'Full DevTools');

    await web.evaluate(() => { console.log('one'); console.warn('two'); fetch('/x.json'); });
    await until(async () => (await text('#tab-console .count')) === '2' && Number(await text('#tab-network .count')) >= 1, 'counters follow the events');
    assert.equal(await visible('#panel-network p.empty:first-of-type'), false, 'the empty state goes away once there are requests');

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

test('the Network tab: rows, filters, search, keyboard, incremental rendering, scrolling and clear', { timeout: 240000 }, async () => {
  const closed = http.createServer((request, response) => response.destroy());
  await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve));
  const deadPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const server = http.createServer((request, response) => {
    const url = request.url;
    if (url === '/') {
      response.setHeader('content-type', 'text/html; charset=utf-8');
      response.end('<title>Net</title><link rel="stylesheet" href="/a.css"><script src="/a.js"></script><img src="/a.png"><h1>net</h1>');
    } else if (url.endsWith('.js')) {
      response.setHeader('content-type', 'text/javascript');
      response.end('window.loaded = 1;');
    } else if (url.endsWith('.css')) {
      response.setHeader('content-type', 'text/css');
      response.end('h1 { color: teal; }');
    } else if (url.endsWith('.png')) {
      response.setHeader('content-type', 'image/png');
      response.end(png);
    } else if (url.startsWith('/missing')) {
      response.statusCode = 404;
      response.end('nope');
    } else {
      response.setHeader('content-type', 'application/json');
      response.end('{"ok":true}');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Net' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url() === `${origin}/`), 'web page');
    const rows = () => panel.evaluate(() => [...document.querySelectorAll('#net-rows .net-row')].map((r) => ({ hidden: r.hidden, cells: [...r.querySelectorAll('.c')].map((c) => c.textContent), url: r.querySelector('.c-url').title, bold: r.querySelector('.c-url b').textContent })));
    const visibleRows = async () => (await rows()).filter((r) => !r.hidden);
    const pressed = () => panel.evaluate(() => [...document.querySelectorAll('#net-filters .filter')].map((b) => b.getAttribute('aria-pressed')));

    await web.evaluate((dead) => {
      fetch('/data.json');
      fetch('/missing.json');
      fetch(`http://127.0.0.1:${dead}/x.json`).catch(() => {});
    }, deadPort);
    await until(async () => (await rows()).length >= 6, 'six kinds of requests listed');
    const all = await rows();
    const kinds = new Set(all.map((r) => r.cells[3]));
    for (const kind of ['Document', 'Script', 'Style', 'Image', 'XHR']) assert.ok(kinds.has(kind), `${kind} is listed: ${[...kinds]}`);
    const doc = all.find((r) => r.url === `${origin}/`);
    assert.equal(doc.bold, new URL(origin).hostname, 'the domain is the bold part');
    assert.equal(doc.cells[0], 'GET');
    assert.equal(doc.cells[6].replace(/Block domain$/, ''), 'Allowed', 'the ad blocker column says Allowed');
    await until(async () => (await rows()).find((r) => r.url.endsWith('/missing.json'))?.cells[2] === '404', 'a 404 shows its status');
    await until(async () => (await rows()).find((r) => r.url.includes(`:${deadPort}/`))?.cells[2] === 'Failed', 'a failed request says Failed');
    assert.equal(await panel.locator('#panel-network p.empty:first-of-type').first().isVisible(), false);
    assert.match(await panel.locator('#net-count').innerText(), /^\d+ of \d+$/);
    assert.equal(await panel.evaluate(() => [...document.querySelectorAll('.row-btn')].every((b) => !b.disabled && b.textContent === 'Block domain')), true, 'row buttons are present and enabled');
    assert.equal(await panel.evaluate(() => document.querySelector('.net-badge').classList.contains('blocked')), false);

    assert.deepEqual(await pressed(), ['true', 'false', 'false', 'false', 'false']);
    await panel.locator('#net-filters [data-filter=errors]').click();
    assert.deepEqual(await pressed(), ['false', 'false', 'true', 'false', 'false']);
    const errors = await visibleRows();
    assert.equal(errors.length, 2, `404 and failure only: ${errors.map((r) => r.url)}`);
    await panel.locator('#net-filters [data-filter=scripts]').click();
    assert.deepEqual((await visibleRows()).map((r) => r.cells[3]), ['Script']);
    await panel.locator('#net-filters [data-filter=xhr]').click();
    assert.equal((await visibleRows()).every((r) => r.cells[3] === 'XHR') && (await visibleRows()).length >= 2, true);
    await panel.locator('#net-filters [data-filter=blocked]').click();
    assert.equal((await visibleRows()).length, 0);
    assert.equal(await panel.locator('#net-nomatch').isVisible(), true, 'a filter with no match says so');
    await panel.locator('#net-filters [data-filter=all]').click();
    assert.equal(await panel.locator('#net-nomatch').isVisible(), false);

    await panel.locator('#net-filters [data-filter=all]').focus();
    await panel.keyboard.press('ArrowRight');
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.filter), 'blocked', 'the arrows move between filters');
    await panel.keyboard.press('ArrowRight');
    await panel.keyboard.press('Enter');
    assert.deepEqual(await pressed(), ['false', 'false', 'true', 'false', 'false'], 'Enter activates the focused filter');
    await panel.keyboard.press('ArrowRight');
    await panel.keyboard.press('Space');
    assert.deepEqual(await pressed(), ['false', 'false', 'false', 'true', 'false'], 'Space activates too');
    await panel.keyboard.press('End');
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.filter), 'xhr');
    await panel.keyboard.press('ArrowRight');
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.filter), 'all', 'the arrows wrap');
    await panel.keyboard.press('Enter');

    await panel.locator('#net-search').fill('a.png');
    assert.deepEqual((await visibleRows()).map((r) => r.cells[3]), ['Image'], 'search by URL');
    await panel.locator('#net-search').fill('127.0.0.1');
    assert.equal((await visibleRows()).length, (await rows()).length, 'search by domain');
    await panel.locator('#net-search').fill('zzz-nothing');
    assert.equal((await visibleRows()).length, 0);
    await panel.keyboard.press('Escape');
    assert.equal(await panel.inputValue('#net-search'), '', 'Escape in the field clears it first');
    assert.equal(Boolean((await invoke('test_state')).webviews.find((w) => w.label === 'devtools-1')), true, 'and does not close the inspector');
    assert.equal((await visibleRows()).length, (await rows()).length);

    await panel.evaluate(() => { document.querySelector('#net-rows .net-row').__mark = 'kept'; });
    await web.evaluate(() => Promise.all(Array.from({ length: 60 }, (_, i) => fetch(`/n${i}.json`))));
    await until(async () => (await rows()).length >= 66, '60 more rows');
    assert.equal(await panel.evaluate(() => document.querySelector('#net-rows .net-row').__mark), 'kept', 'rows are updated in place, never rebuilt');
    const bottom = () => panel.evaluate(() => { const s = document.getElementById('net-table'); return s.scrollHeight - s.clientHeight - s.scrollTop; });
    await until(async () => (await bottom()) < 8, 'the view follows the bottom');
    await panel.evaluate(() => { document.getElementById('net-table').scrollTop = 0; });
    await sleep(300);
    await web.evaluate(() => Promise.all(Array.from({ length: 10 }, (_, i) => fetch(`/m${i}.json`))));
    await until(async () => (await rows()).length >= 76, '10 more rows');
    await sleep(500);
    assert.equal(await panel.evaluate(() => document.getElementById('net-table').scrollTop), 0, 'scrolled up: the view stays put');
    await panel.evaluate(() => { const s = document.getElementById('net-table'); s.scrollTop = s.scrollHeight; });
    await sleep(300);
    await web.evaluate(() => Promise.all(Array.from({ length: 10 }, (_, i) => fetch(`/k${i}.json`))));
    await until(async () => (await rows()).length >= 86, '10 rows at the bottom');
    await until(async () => (await bottom()) < 8, 'back at the bottom it follows again');

    const shots = path.join(SHOTS_DIR, 'devtools-ui');
    fs.mkdirSync(shots, { recursive: true });
    await panel.locator('#net-search').fill('127.0.0.1');
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(500);
      await panel.screenshot({ path: path.join(shots, `network-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await panel.locator('#net-clear').click();
    await until(async () => (await rows()).length === 0 && (await invoke('test_devtools_stats', { window: 1 })).inspector.network === 0, 'clear empties the list and the host');
    assert.equal(await panel.locator('#panel-network p.empty:first-of-type').first().isVisible(), true, 'the empty state is back');
    await web.evaluate(() => fetch('/after.json'));
    await until(async () => (await rows()).length === 1, 'new requests come after a clear');
  } finally {
    await g.close();
    server.close();
  }
});

test('the Console tab: levels, literal text, filters, evaluation field with history, cap line and clear', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<title>Console page</title><h1>console</h1><script>function shout(){ console.error("boom"); }</script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Console page' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url() === `${origin}/`), 'web page');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    const rows = () => panel.evaluate(() => [...document.querySelectorAll('#con-rows .con-row')].map((r) => ({ hidden: r.hidden, level: r.classList[1], text: r.querySelector('.con-text').textContent, src: r.querySelector('.con-src').textContent, time: r.querySelector('.con-time').textContent, label: r.querySelector('svg').getAttribute('aria-label') })));
    const visibleRows = async () => (await rows()).filter((r) => !r.hidden);
    const pressed = () => panel.evaluate(() => [...document.querySelectorAll('#con-filters .filter')].map((b) => b.getAttribute('aria-pressed')));
    const submit = async (code) => { await panel.locator('#con-input').fill(code); await panel.keyboard.press('Enter'); };

    await panel.locator('#tab-console').click();
    assert.equal(await panel.locator('#panel-console p.empty').first().isVisible(), true, 'empty state with nothing logged');
    assert.equal(await panel.locator('#con-input').isVisible(), true, 'the evaluation field is always there');

    await web.evaluate(() => {
      console.log('hello', { a: 1 });
      console.info('info line');
      console.warn('careful');
      shout();
      console.log('<img src=x onerror="window.pwned=1"><b>bold</b>');
      setTimeout(() => { throw new Error('thrown on purpose'); }, 0);
    });
    await until(async () => (await rows()).length >= 6, 'six messages');
    const all = await rows();
    const by = (text) => all.find((r) => r.text.includes(text));
    assert.equal(by('hello').level, 'log');
    assert.equal(by('careful').level, 'warn');
    assert.equal(by('careful').label, 'Warning');
    assert.equal(by('boom').level, 'error');
    assert.equal(by('thrown on purpose').level, 'error', 'an uncaught exception is an error row');
    assert.match(by('boom').src, /:\d+$/, 'source and line');
    assert.match(by('boom').time, /^\d{2}:\d{2}:\d{2}$/, 'time of day');
    assert.equal(by('<img').text, '<img src=x onerror="window.pwned=1"><b>bold</b>', 'markup is shown literally');
    assert.equal(await panel.evaluate(() => document.querySelectorAll('#con-rows img, #con-rows b').length), 0, 'and never becomes an element');
    assert.equal(await web.evaluate(() => window.pwned), undefined);
    assert.equal(await panel.evaluate(() => window.pwned), undefined);
    assert.match(await panel.locator('#con-count').innerText(), /^\d+ of \d+$/);

    assert.deepEqual(await pressed(), ['true', 'false', 'false', 'false']);
    await panel.locator('#con-filters [data-filter=error]').click();
    assert.deepEqual((await visibleRows()).map((r) => r.level), ['error', 'error']);
    await panel.locator('#con-filters [data-filter=warn]').click();
    assert.deepEqual((await visibleRows()).map((r) => r.text), ['careful']);
    await panel.locator('#con-filters [data-filter=log]').click();
    assert.equal((await visibleRows()).every((r) => r.level === 'log' || r.level === 'info'), true);
    assert.equal((await visibleRows()).length, 3, 'logs include info');
    await panel.locator('#con-filters [data-filter=all]').focus();
    await panel.keyboard.press('ArrowRight');
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.filter), 'error', 'the arrows move between filters');
    await panel.keyboard.press('Enter');
    assert.deepEqual(await pressed(), ['false', 'true', 'false', 'false']);
    await panel.keyboard.press('End');
    await panel.keyboard.press('ArrowRight');
    assert.equal(await panel.evaluate(() => document.activeElement.dataset.filter), 'all', 'the arrows wrap');
    await panel.keyboard.press('Space');
    assert.equal((await visibleRows()).length, (await rows()).length);

    await submit('1+1');
    await until(async () => (await rows()).some((r) => r.text === '2' && r.level === 'log'), '1+1 gives 2');
    assert.equal(await panel.inputValue('#con-input'), '', 'the field is emptied');
    await submit('document.title');
    await until(async () => (await rows()).some((r) => r.text === '"Console page"'), 'document.title is evaluated in the page');
    await submit('nope()');
    await until(async () => (await rows()).some((r) => r.level === 'error' && /ReferenceError/.test(r.text)), 'an error is shown as an error row');
    await submit('"<img src=x onerror=1>"');
    await until(async () => (await rows()).some((r) => r.text.includes('<img src=x onerror=1>')), 'a returned string with markup is literal');

    await panel.locator('#con-input').focus();
    await panel.keyboard.type('draft');
    await panel.keyboard.press('ArrowUp');
    assert.equal(await panel.inputValue('#con-input'), '"<img src=x onerror=1>"', 'ArrowUp recalls the last expression');
    await panel.keyboard.press('ArrowUp');
    assert.equal(await panel.inputValue('#con-input'), 'nope()');
    await panel.keyboard.press('ArrowUp');
    await panel.keyboard.press('ArrowUp');
    assert.equal(await panel.inputValue('#con-input'), '1+1');
    await panel.keyboard.press('ArrowUp');
    assert.equal(await panel.inputValue('#con-input'), '1+1', 'the oldest stays put');
    for (let i = 0; i < 4; i += 1) await panel.keyboard.press('ArrowDown');
    assert.equal(await panel.inputValue('#con-input'), 'draft', 'ArrowDown comes back to what was typed');
    await panel.keyboard.press('Escape');
    assert.equal(await panel.inputValue('#con-input'), '', 'Escape in the field clears it first');
    assert.equal(Boolean((await invoke('test_state')).webviews.find((w) => w.label === 'devtools-1')), true, 'and does not close the inspector');

    await panel.evaluate(() => { document.querySelector('#con-rows .con-row').__mark = 'kept'; });
    await web.evaluate(() => console.log('one more'));
    await until(async () => (await rows()).some((r) => r.text === 'one more'), 'one more row');
    assert.equal(await panel.evaluate(() => document.querySelector('#con-rows .con-row').__mark), 'kept', 'rows are appended, never rebuilt');

    const shots = path.join(SHOTS_DIR, 'devtools-ui');
    fs.mkdirSync(shots, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(500);
      await panel.screenshot({ path: path.join(shots, `console-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await panel.locator('#con-clear').click();
    await until(async () => (await rows()).length === 0 && (await invoke('test_devtools_stats', { window: 1 })).inspector.console === 0, 'clear empties the list and the host');
    assert.equal(await panel.locator('#panel-console p.empty').first().isVisible(), true, 'the empty state is back');

    await web.evaluate(() => { for (let i = 0; i < 520; i += 1) console.log(`n${i}`); });
    await until(async () => (await rows()).some((r) => r.text === 'n519'), 'the burst arrives');
    const capped = await rows();
    assert.equal(capped.length, 500, 'the console keeps 500 messages');
    assert.equal(capped[0].text, 'n20', 'the oldest ones were dropped');
    assert.equal(await panel.locator('#con-cap').isVisible(), true, 'a line says older messages were dropped');
    assert.match(await panel.locator('#con-cap').innerText(), /500/);
    await panel.locator('#con-clear').click();
    await until(async () => (await rows()).length === 0, 'cleared again');
    assert.equal(await panel.locator('#con-cap').isVisible(), false, 'the cap line goes with the messages');
  } finally {
    await g.close();
    server.close();
  }
});

test('the Budget tab: cards, top domains, exact totals after the cap, RAM sampler only while shown', { timeout: 300000 }, async () => {
  let third = '';
  const server = http.createServer((request, response) => {
    const send = (type, body) => { response.setHeader('content-type', type); response.setHeader('access-control-allow-origin', '*'); response.end(body); };
    if (request.url === '/big.js') send('application/javascript', `/*${'x'.repeat(50000)}*/`);
    else if (request.url === '/pic.png') send('image/png', Buffer.alloc(3000, 1));
    else if (request.url.startsWith('/f/')) send('text/plain', 'y'.repeat(100));
    else send('text/html; charset=utf-8', `<title>Budget page</title><h1>budget</h1><script src="${third}/big.js"></script><img src="/pic.png">`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;
  third = `http://localhost:${port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const stats = async () => (await invoke('test_devtools_stats', { window: 1 })).inspector;
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Budget page' && !t.loading), 'page loaded');
    const web = await until(async () => g.pages().find((p) => p.url() === `${origin}/`), 'web page');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    const card = (name) => panel.locator(`#b-${name}`).innerText();
    const rows = () => panel.evaluate(() => [...document.querySelectorAll('#b-rows tr')].map((r) => ({ domain: r.querySelector('.dom').textContent, size: r.children[1].textContent, share: r.children[2].textContent, width: r.querySelector('.bar-fill').style.width })));
    const sizeText = (n) => { let i = 0; let v = n; while (v >= 1024 && i < 3) { v /= 1024; i += 1; } return `${i ? v.toFixed(1) : v} ${['B', 'KB', 'MB', 'GB'][i]}`; };

    assert.equal((await stats()).ramRunning, false, 'no sampler while Network is shown');
    await web.reload();
    await until(async () => (await stats()).requests >= 2, 'the page requests are counted');
    await panel.locator('#tab-budget').click();
    assert.equal(await panel.locator('#panel-budget').isVisible(), true);
    await until(async () => (await card('requests')) === String((await stats()).requests), 'the requests card follows the host');
    await until(async () => (await rows()).length >= 2, 'two domains');
    const top = await rows();
    assert.deepEqual(top.map((r) => r.domain).slice(0, 2), ['localhost', '127.0.0.1'], 'heaviest domain first');
    assert.equal(top[0].width, '100%');
    assert.ok(parseInt(top[1].width, 10) < 20, 'the bar is proportional');
    assert.equal(await card('third'), '1');
    assert.match(await card('blocked'), /^\d+$/);
    await until(async () => (await card('weight')) === sizeText((await stats()).bytes), 'the weight card follows the host');
    assert.ok((await stats()).bytes >= 53000);

    await until(async () => (await stats()).ramSamples >= 2, 'the sampler measures the tab at least twice', 20000);
    assert.equal((await stats()).ramRunning, true);
    const ram = await until(async () => { const text = await card('ram'); return text !== '—' && text; }, 'the memory card shows a value');
    assert.match(ram, /\d+(\.\d)? (KB|MB|GB)( approx\.)?$/);

    const shots = path.join(SHOTS_DIR, 'devtools-ui');
    fs.mkdirSync(shots, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(500);
      await panel.screenshot({ path: path.join(shots, `budget-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await web.evaluate(async () => {
      for (let batch = 0; batch < 14; batch += 1) {
        await Promise.all(Array.from({ length: 50 }, (_, n) => fetch(`http://localhost:${location.port}/f/${batch * 50 + n}`).then((r) => r.text())));
      }
    });
    await until(async () => (await stats()).requests >= 702, '700 more requests', 40000);
    await until(async () => { const s = await stats(); return (await card('requests')) === String(s.requests) && (await card('weight')) === sizeText(s.bytes); }, 'the cards equal the host totals');
    const after = await stats();
    assert.ok(after.network <= 500, 'the log is capped');
    assert.ok(after.requests >= 702 && after.bytes >= 53000 + 70000, 'but the totals kept counting past the cap');

    await panel.locator('#tab-network').click();
    await until(async () => (await stats()).ramRunning === false, 'the sampler stops when Budget is hidden');
    const stopped = (await stats()).ramSamples;
    await sleep(4500);
    assert.equal((await stats()).ramSamples, stopped, 'no sample while Budget is hidden');
    await panel.locator('#tab-budget').click();
    await until(async () => (await stats()).ramSamples > stopped, 'it starts again with Budget');

    await invoke('test_devtools', { window: 1, open: false });
    await until(async () => (await stats()).ramRunning === false, 'the sampler stops when the inspector closes');
    const closed = (await stats()).ramSamples;
    await sleep(4500);
    assert.equal((await stats()).ramSamples, closed, 'no sample after closing');
  } finally {
    await g.close();
    server.close();
  }
});

test('the inspector handle: drag, keys and dock switch keep each size', { timeout: 300000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<title>Handle</title><h1>handle</h1>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${origin}/`]);
    await until(async () => (await tabs()).find((t) => t.title === 'Handle' && !t.loading), 'page loaded');
    await invoke('test_devtools', { window: 1, open: true });
    const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
    const shots = path.join(SHOTS_DIR, 'devtools-ui');
    fs.mkdirSync(shots, { recursive: true });
    const view = async (label) => {
      const s = await invoke('test_state');
      const w = s.webviews.find((x) => x.label === label);
      return { x: w.x / s.scale, y: w.y / s.scale, width: w.width / s.scale, height: w.height / s.scale, scale: s.scale };
    };
    const size = () => panel.evaluate(() => window.guppyDevtools.snapshot().then((s) => [s.dock, s.size]));
    const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1, `${label}: ${a} vs ${b}`);
    const stats = () => invoke('test_devtools_stats', { window: 1 });
    const wait = (dock, value, label) => until(async () => { const [d, s] = await size(); return d === dock && s === value; }, label);

    assert.deepEqual(await panel.evaluate(() => { const g = document.getElementById('grip'); const r = g.getBoundingClientRect(); return [g.getAttribute('role'), g.getAttribute('aria-orientation'), r.height, r.width === window.innerWidth, getComputedStyle(g).cursor]; }), ['separator', 'horizontal', 6, true, 'ns-resize'], 'the handle is a 6 px horizontal strip along the top edge');
    assert.deepEqual(await size(), ['bottom', 280]);
    const total = (await stats()).page.height;
    near((await view('devtools-1')).height, 280, 'panel height');

    const osDrag = await invoke('test_drag', { from: [10, 10], to: [10, 10], steps: 1 }).then(() => true, () => false);
    const drag = async (dock, delta, steps = 12) => {
      const along = dock === 'right' ? 'x' : 'y';
      const grab = (await view('devtools-1'))[along] + 3;
      const pos = (v) => (dock === 'right' ? [v, 300] : [200, v]);
      if (osDrag) return invoke('test_drag', { from: pos(grab), to: pos(grab + delta), steps });
      await panel.mouse.move(...(dock === 'right' ? [3, 100] : [100, 3]));
      await panel.mouse.down();
      for (let i = 1; i <= steps; i += 1) {
        if (i === steps) await sleep(250);
        const at = grab + (delta * i) / steps - (await view('devtools-1'))[along];
        await panel.mouse.move(...(dock === 'right' ? [at, 100] : [100, at]));
        await sleep(25);
      }
      await panel.mouse.up();
    };

    const seen = new Set();
    let done = false;
    const running = drag('bottom', -100, 16).finally(() => { done = true; });
    while (!done) { seen.add((await view('devtools-1')).height); await sleep(15); }
    await running;
    await wait('bottom', 380, 'a drag of 100 px up grows the panel by 100');
    assert.ok(seen.size >= 3, `the page follows the pointer while dragging: ${[...seen]}`);
    near((await view('devtools-1')).height, 380, 'panel height after the drag');
    near((await view(`tab-${first}`)).height + 380, total, 'the page gives the panel its room');
    assert.equal(await panel.evaluate(() => document.getElementById('grip').classList.contains('dragging')), false, 'the highlight ends with the drag');

    await drag('bottom', 2000, 8);
    await wait('bottom', 140, 'dragged past the bottom limit the panel keeps its minimum');
    await drag('bottom', -5000, 8);
    await until(async () => (await size())[1] === total - 160, 'dragged past the top limit the page keeps its minimum');
    await drag('bottom', total - 160 - 380, 8);
    await wait('bottom', 380, 'dragged back down to 380');

    await panel.keyboard.press('Alt+ArrowUp');
    await wait('bottom', 404, 'Alt+Up grows by 24 px');
    await panel.keyboard.press('Alt+ArrowDown');
    await panel.keyboard.press('Alt+ArrowDown');
    await wait('bottom', 356, 'Alt+Down twice shrinks by 48 px');
    await panel.locator('#grip').focus();
    await panel.keyboard.press('ArrowUp');
    await wait('bottom', 380, 'ArrowUp on the focused handle grows it too');
    await panel.keyboard.press('ArrowLeft');
    assert.deepEqual(await size(), ['bottom', 380], 'Left means nothing on a horizontal handle');
    await panel.locator('#grip').blur();
    await panel.keyboard.press('Alt+ArrowDown');
    await wait('bottom', 356, 'back to 356');
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(400);
      await panel.screenshot({ path: path.join(shots, `resize-bottom-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await panel.locator('#dock').click();
    await wait('right', 400, 'the right dock has its own size');
    near((await view('devtools-1')).width, 400, 'panel width');
    assert.deepEqual(await panel.evaluate(() => { const g = document.getElementById('grip'); const r = g.getBoundingClientRect(); return [g.getAttribute('aria-orientation'), r.width, r.height === window.innerHeight, getComputedStyle(g).cursor, g.getAttribute('aria-valuenow')]; }), ['vertical', 6, true, 'ew-resize', '400']);
    assert.deepEqual(await panel.evaluate(() => { const bar = document.querySelector('.bar'); const boxes = [...bar.children].filter((c) => c.tagName !== 'H1' && c.offsetWidth).map((c) => c.getBoundingClientRect()); return boxes.filter((b, i) => i && b.left < boxes[i - 1].right - 0.5).length; }), 0, 'no header control overlaps its neighbour at the default right width');
    await drag('right', -80);
    await wait('right', 480, 'a drag of 80 px left widens the panel by 80');
    near((await view('devtools-1')).width, 480, 'panel width after the drag');
    await panel.keyboard.press('Alt+ArrowUp');
    await wait('right', 504, 'Alt+Up grows the right panel too');
    await panel.locator('#grip').focus();
    await panel.keyboard.press('ArrowRight');
    await wait('right', 480, 'ArrowRight on the focused handle narrows it');
    await panel.keyboard.press('ArrowLeft');
    await wait('right', 504, 'ArrowLeft widens it');
    await panel.keyboard.press('ArrowUp');
    assert.deepEqual(await size(), ['right', 504], 'Up means nothing on a vertical handle');
    await panel.locator('#grip').blur();
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await sleep(400);
      await panel.screenshot({ path: path.join(shots, `resize-right-${theme}.png`) });
    }
    await panel.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

    await panel.locator('#dock').click();
    await wait('bottom', 356, 'back at the bottom each size is kept');
    near((await view('devtools-1')).height, 356, 'bottom height kept');
    await panel.locator('#dock').click();
    await wait('right', 504, 'and the right size is kept');
  } finally {
    await g.close();
    server.close();
  }
});
