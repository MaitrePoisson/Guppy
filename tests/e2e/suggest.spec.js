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

test('suggestions: typing lists history while the field keeps the focus, arrows and Enter open one, Escape closes', { timeout: 180000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end(`<title>Reef ${request.url.slice(1)}</title>ok`); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-suggest-'));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(['alpha', 'omega'].map((n, i) => ({ id: n, url: `${base}${n}`, title: `Coral reef ${n}`, visitedAt: i + 1 }))));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const field = g.ui.locator('#omnibox');
    const active = () => g.ui.evaluate(() => window.guppy.tabs.list().then((l) => l.find((t) => t.active)));
    const overlay = () => g.pages().find((p) => p.url().includes('suggest.html'));
    const rows = () => overlay()?.evaluate(() => [...document.querySelectorAll('.row')].map((r) => ({ title: r.querySelector('.title').textContent, selected: r.getAttribute('aria-selected') === 'true' }))).catch(() => null);

    await field.click();
    await g.ui.keyboard.type('cora', { delay: 80 });
    await until(async () => (await rows())?.length === 2, 'two suggestions');
    await sleep(600);
    assert.equal(await field.inputValue(), 'cora', 'the typed text stays');
    assert.equal(await g.ui.evaluate(() => document.activeElement.id), 'omnibox');
    await g.screenshot('suggest-list', overlay());

    await g.ui.keyboard.press('Escape');
    await until(() => !overlay(), 'Escape closes the list');
    assert.equal(await field.inputValue(), 'cora');

    await g.ui.keyboard.type('l');
    await until(async () => (await rows())?.length === 2, 'the list comes back');
    await g.ui.keyboard.press('ArrowDown');
    await until(async () => (await rows())?.[0].selected, 'first row selected');
    const chosen = await field.inputValue();
    assert.ok(chosen.startsWith(base), chosen);
    await g.ui.keyboard.press('Enter');
    await until(async () => (await active()).url === chosen && !overlay(), 'the chosen page opens');

    await field.click();
    await g.ui.keyboard.type('omega', { delay: 80 });
    await until(async () => (await rows())?.length === 1, 'one suggestion');
    await overlay().locator('.row').dispatchEvent('mousedown');
    await until(async () => (await active()).url === `${base}omega` && !overlay(), 'a click opens the page');
  } finally {
    await g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
