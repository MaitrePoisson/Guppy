// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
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

const PAGE = `<title>Song</title><button onclick="const a = new AudioContext(); const o = a.createOscillator(); const v = a.createGain(); v.gain.value = 0.01; o.connect(v).connect(a.destination); o.start()">play</button>`;

test('a playing tab shows a speaker, which mutes and restores it', { timeout: 180000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end(PAGE); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base);
    const web = await g.page(base);
    const speaker = g.ui.locator('.tab.active .audio');
    const state = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    assert.equal(await speaker.isVisible(), false);
    await web.locator('button').click();
    await until(() => speaker.isVisible(), 'the speaker appears');
    assert.equal(await speaker.getAttribute('aria-label'), 'Mute tab');
    await speaker.click();
    await until(async () => (await state()).muted, 'muted');
    assert.equal(await speaker.getAttribute('aria-label'), 'Unmute tab');
    await g.screenshot('mute', g.ui);
    await speaker.click();
    await until(async () => !(await state()).muted, 'restored');
  } finally {
    await g.close();
    server.close();
  }
});
