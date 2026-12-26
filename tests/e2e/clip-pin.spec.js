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
  while (Date.now() < end) {
    const value = await fn().catch(() => null);
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const clipboard = () => execFileSync('powershell', ['-NoProfile', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw'], { encoding: 'utf8' }).replace(/\r?\n$/, '').replace(/\r\n/g, '\n');

const WORDS = 'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(3);
const PAGE = `<!doctype html><title>Pin me</title><body><article><h1>Pin me</h1>
<p id="intro">An introduction. ${WORDS}</p>
<table><tr><th>Name</th><th>Value</th></tr><tr><td>alpha</td><td>1</td></tr></table>
<pre><code>const answer = 42;</code></pre>
<p>${WORDS}</p><p>${WORDS}</p></article></body>`;

const HOSTILE = [
  '<p>safe text</p>',
  '<img src="x" alt="the alt text" onerror="window.__pwned = 1">',
  '<script>window.__pwned = 2</script>',
  '<a href="javascript:window.__pwned = 3">a trap</a>',
  '<table><tr><th>H</th></tr><tr><td>cell</td></tr></table>',
  '<pre><code>let x = 1;</code></pre>',
].join('');
const item = (id, title, html) => ({ id, title, url: 'https://a.test/page', markdown: `# ${title}\n\nbody ${id}`, html, at: 1, scope: 'page' });

test('pinning from the menu opens the panel with the item first and selected; its content is shown inert; copy and unpin work', { timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-clip-pin-'));
  fs.writeFileSync(path.join(dir, 'clips.json'), JSON.stringify([item('old', 'Old clip', HOSTILE)]));
  const server = http.createServer((request, response) => response.setHeader('content-type', 'text/html; charset=utf-8').end(PAGE));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ language: 'en', userDataDir: dir });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const active = await until(async () => (await tabs()).find((t) => t.active), 'first tab');
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [active.id, base + '/']);
    await until(async () => (await tabs()).find((t) => t.title === 'Pin me' && !t.loading), 'page loaded');
    const site = () => g.pages().filter((p) => p.url() === base + '/').at(-1);
    const panel = () => g.pages().find((p) => p.url().includes('clip.html'));

    await invoke('test_context_menu');
    await site().locator('#intro').click({ button: 'right' });
    const menu = await until(async () => { const m = await invoke('test_context_menu'); return m && m.entries ? m : null; }, 'a menu was requested');
    assert.ok(menu.entries.some((e) => e.type === 'submenu' && e.items.some((i) => i.id === 'clip.pinPage')));
    assert.equal(panel(), undefined, 'the panel is closed before pinning');
    assert.equal(await invoke('test_context_pick', { id: 'clip.pinPage' }), true);

    const p = await until(async () => panel() && (await panel().locator('.pill').count()) === 2 && panel(), 'the panel lists both items');
    assert.deepEqual(await p.locator('.pill').allTextContents(), ['Pin me', 'Old clip'], 'the new item arrives first');
    assert.equal(await p.locator('.pill[aria-selected="true"]').textContent(), 'Pin me', 'and is selected');
    const view = p.locator('#view');
    assert.match(await view.textContent(), /An introduction\./);
    assert.equal(await view.locator('table').count(), 1);
    assert.equal(await view.locator('pre code').textContent(), 'const answer = 42;');
    assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#view table')).overflowX), 'auto', 'tables scroll sideways');
    await g.screenshot('clip-pinned-page', p);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8'));
    assert.equal(stored.length, 2);
    assert.equal(stored[0].title, 'Pin me');

    await p.locator('.pill', { hasText: 'Old clip' }).click();
    assert.equal(await p.locator('.pill[aria-selected="true"]').textContent(), 'Old clip');
    assert.match(await view.textContent(), /safe text/);
    assert.match(await view.textContent(), /the alt text/, 'a remote image shows its alt text');
    assert.equal(await view.locator('img, script, a, [onerror], [href], [src]').count(), 0, 'nothing live is left in the item');
    assert.equal(await p.evaluate(() => window.__pwned), undefined, 'no injected script ran');
    assert.doesNotMatch(await view.innerHTML(), /javascript:|onerror|<script/i);
    assert.equal(await view.locator('table').count(), 1);
    assert.equal(await view.locator('pre code').textContent(), 'let x = 1;');

    await g.screenshot('clip-pinned-hostile', p);
    execFileSync('powershell', ['-NoProfile', '-Command', 'Set-Clipboard -Value "before"']);
    await p.locator('#copy').click();
    await until(async () => clipboard() === '# Old clip\n\nbody old', 'Copy Markdown puts the Markdown of the item on the clipboard');

    await p.locator('#unpin').click();
    await until(async () => (await p.locator('.pill').count()) === 1, 'the item was unpinned');
    assert.equal(await p.locator('.pill[aria-selected="true"]').textContent(), 'Pin me');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'clips.json'), 'utf8')).map((c) => c.id).length, 1);

    await site().locator('#intro').click({ button: 'right' });
    await until(async () => { const m = await invoke('test_context_menu'); return m && m.entries ? m : null; }, 'a second menu');
    await invoke('test_context_pick', { id: 'clip.pinPage' });
    await sleep(1000);
    assert.equal(await p.locator('.pill').count(), 1, 'the same page pinned again replaces its earlier item');
    await p.locator('#unpin').click();
    await until(async () => (await p.locator('#empty').isVisible()), 'the empty state is back');
  } finally {
    await g.close().catch(() => {});
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
