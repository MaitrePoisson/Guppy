// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');
const { twoHosts } = require('../helpers/two-hosts');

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

const PAGE = (resources) => `<title>Shop</title><body>shop
<img src="${resources}/banner.png">
<script src="${resources}/ad.js"></script></body>`;

async function open(g, hosts) {
  const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const first = (await until(async () => (await tabs()).find((t) => t.active), 'first tab')).id;
  await invoke('test_devtools', { window: 1, open: true });
  const panel = await until(async () => g.pages().find((p) => p.url().includes('/devtools/devtools.html') && p.evaluate(() => document.getElementById('tab-network').getAttribute('aria-selected') !== null)), 'inspector page');
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, `${hosts.page}/`]);
  const tab = await until(async () => (await tabs()).find((t) => t.title === 'Shop' && !t.loading), 'page loaded');
  const row = (name) => panel.locator(`.net-row:has(.c-url[title$="/${name}"])`).last();
  const state = async (name) => ({ badge: await row(name).locator('.net-badge').innerText(), button: await row(name).locator('.row-btn').innerText() });
  const rule = () => panel.locator('#net-rule').innerText();
  const reload = async () => {
    await invoke('nav_action', { id: tab.id, name: 'reload' });
    await sleep(300);
    await until(async () => (await tabs()).find((t) => t.id === tab.id && !t.loading), 'reloaded');
  };
  return { panel, row, state, rule, reload };
}

test('the inspector blocks and allows a domain from a row, shows the rule, and keeps it', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-devtools-rules-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const { panel, row, state, rule, reload } = await open(g, hosts);
    await until(async () => (await state('banner.png')).badge === 'Allowed', 'the image row is listed');
    assert.deepEqual(await state('banner.png'), { badge: 'Allowed', button: 'Block domain' });
    assert.equal(await row('banner.png').locator('.row-btn').isEnabled(), true, 'the row button works now');

    await row('banner.png').locator('.row-btn').click();
    await until(async () => (await rule()) === 'Blocked by your rule on localhost', 'the rule is shown');
    assert.deepEqual(await state('ad.js'), { badge: 'Allowed', button: 'Allow' }, 'the other rows of the domain follow the new verdict');
    const file = path.join(dir, 'domain-rules.json');
    await until(async () => JSON.parse(fs.readFileSync(file, 'utf8')).blocked.join() === 'localhost', 'the rule is written to disk');

    const before = hosts.received('resource').length;
    await reload();
    await until(async () => (await state('banner.png')).badge === 'Blocked', 'the next request is refused');
    assert.deepEqual(await state('ad.js'), { badge: 'Blocked', button: 'Allow' });
    assert.equal(hosts.received('resource').length, before, 'the blocked domain received nothing more');

    await row('banner.png').locator('.row-btn').click();
    await until(async () => (await rule()) === 'Allowed by your rule on localhost', 'allowed by the user');
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { blocked: [], allowed: ['localhost'] });
    await reload();
    await until(async () => (await state('banner.png')).badge === 'Allowed', 'allowed again');
    assert.ok(hosts.received('resource').length > before, 'the domain is reachable again');
    assert.equal((await state('banner.png')).button, 'Block domain');

    const answers = await panel.evaluate(async () => {
      const bad = [];
      for (const call of [() => window.guppyDevtools.domainRule('not-in-the-log.example', 'block'), () => window.guppyDevtools.domainRule('localhost', 'nope'), () => window.guppyDevtools.explain(987654321)]) {
        bad.push(await call().then(() => 'accepted', (e) => String(e)));
      }
      return bad;
    });
    assert.ok(answers.every((a) => a !== 'accepted'), `refused: ${answers}`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'domain-rules.json'), 'utf8')).blocked.length, 0, 'a domain absent from the log gets no rule');
  } finally {
    await g.close();
    hosts.close();
  }
});

test('the rule of a list line is shown, and Allow lets a listed tracker through', { timeout: 300000 }, async () => {
  const hosts = await twoHosts(PAGE);
  const g = await launchApp({ language: 'en', env: { GUPPY_ADBLOCK_RULES: '||localhost^$third-party\n' } });
  try {
    const { row, state, rule, reload } = await open(g, hosts);
    await until(async () => (await state('banner.png')).badge === 'Blocked', 'the listed tracker is blocked');
    assert.deepEqual(await state('banner.png'), { badge: 'Blocked', button: 'Allow' });
    assert.deepEqual(hosts.received('resource'), []);
    await row('banner.png').click({ position: { x: 4, y: 4 } });
    await until(async () => (await rule()) === 'Blocked by filter: ||localhost^$third-party', 'the list line is shown');

    await row('banner.png').locator('.row-btn').click();
    await until(async () => (await rule()) === 'Allowed by your rule on localhost', 'the user rule wins');
    await reload();
    await until(async () => (await state('banner.png')).badge === 'Allowed', 'the tracker goes through');
    assert.ok(hosts.received('resource').includes('/banner.png'), 'the server saw the request');
  } finally {
    await g.close();
    hosts.close();
  }
});
