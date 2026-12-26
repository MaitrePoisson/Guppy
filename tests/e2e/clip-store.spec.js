// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 20000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const clipboard = () => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'], { encoding: 'utf8' }).replace(/\r?\n$/, '').replace(/\r\n/g, '\n');

const MARKDOWN = '# Caf\u00e9 \u2615\n\nFirst "line"\n\n- one\n- two';
const item = (id, markdown) => ({ id, title: `Title ${id}`, url: 'https://a.test/', markdown, html: `<p>${id}</p>`, at: 1, scope: 'page' });

test('clip store: the list comes from clips.json, copy puts the Markdown on the clipboard, remove persists, web pages are refused', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-clip-store-'));
  fs.writeFileSync(path.join(dir, 'clips.json'), JSON.stringify([item('one', MARKDOWN), item('two', 'second')]));
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html').end('<title>Plain</title><p>plain</p>'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const site = `127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const home = await until(() => g.page('guppy.localhost/home'), 'home page');
    await home.waitForFunction(() => window.guppyInternal && window.guppyInternal.clip);
    const listed = await home.evaluate(() => window.guppyInternal.clip.list());
    assert.deepEqual(listed.map((c) => c.id), ['one', 'two']);
    assert.equal(listed[0].truncated, false);

    execFileSync('powershell', ['-NoProfile', '-Command', 'Set-Clipboard -Value "before"']);
    await home.evaluate(() => window.guppyInternal.clip.copy('one'));
    await until(() => clipboard() === MARKDOWN, 'the Markdown of the item is on the clipboard');

    const refused = await home.evaluate(() => window.guppyInternal.clip.copy('missing').then(() => 'allowed', (e) => String(e.message || e)));
    assert.match(refused, /unknown clip/);
    assert.equal(clipboard(), MARKDOWN, 'a refused copy leaves the clipboard as it was');

    assert.equal(await home.evaluate(() => window.guppyInternal.clip.remove('one')), true);
    assert.equal(await home.evaluate(() => window.guppyInternal.clip.remove('one')), false);
    assert.deepEqual((await home.evaluate(() => window.guppyInternal.clip.list())).map((c) => c.id), ['two']);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8')).map((c) => c.id), ['two']);

    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://${site}/`);
    await until(async () => (await tabs()).find((t) => t.url.includes(site) && !t.loading), 'web page loaded');
    const web = await g.page(site);
    for (const [command, args] of [['clip_list', {}], ['clip_copy', { id: 'two' }], ['clip_remove', { id: 'two' }]]) {
      const answer = await web.evaluate(({ c, a }) => window.__TAURI_INTERNALS__.invoke(c, a).then(() => 'allowed', (e) => String(e)), { c: command, a: args });
      assert.match(answer, new RegExp(`${command} not allowed on window`), command);
    }
  } finally {
    await g.close();
    server.close();
  }
});
