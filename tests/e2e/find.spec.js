const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launchApp, SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timed out: ' + label);
}

// "guppy" three times, the last one far below the fold; a button counts the clicks that reach the page.
const PAGE = `<title>Find</title><body style="margin:0"><p>guppy one</p><p style="margin-top:2500px">guppy two</p><p style="margin-top:2500px">guppy three</p>
<button id=b style="position:fixed;left:30px;top:300px;width:120px;height:40px" onclick="document.title='clicked'">Click</button>`;

// Helpers shared by the tests: they reach the page tab and the overlay through the main process.
function tools(g) {
  const inOverlay = (js) => g.app.evaluate(async ({ webContents }, code) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/find/find.html') && !w.isDestroyed());
    return wc ? wc.executeJavaScript(code) : undefined;
  }, js);
  const inPage = (js) => g.app.evaluate(({ webContents }, code) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://localhost')).executeJavaScript(code), js);
  const key = (target, keyCode, modifiers = []) => g.app.evaluate(({ webContents }, [tgt, k, m]) => {
    const wcs = webContents.getAllWebContents();
    const wc = tgt === 'overlay' ? wcs.find((w) => w.getURL().endsWith('/find/find.html')) : wcs.find((w) => w.getURL().startsWith('http://localhost'));
    for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: k, modifiers: m });
  }, [target, keyCode, modifiers]);
  const type = (text) => g.app.evaluate(({ webContents }, s) => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/find/find.html')).insertText(s), text);
  const count = () => inOverlay("document.getElementById('count').textContent");
  const overlayBounds = () => g.app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    const kids = w.contentView.children;
    return { n: kids.length, bounds: kids[kids.length - 1].getBounds(), content: w.getContentSize() };
  });
  const pageFocused = () => g.app.evaluate(({ webContents }) => webContents.getFocusedWebContents()?.getURL().startsWith('http://localhost'));
  return { inOverlay, inPage, key, type, count, overlayBounds, pageFocused };
}

async function openTab(g, win, url) {
  const tabs = () => win.evaluate(() => window.guppy.tabs.list());
  const act = async () => (await tabs()).find((t) => t.active);
  await until(async () => (await act())?.title, 'home');
  await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await act()).id, url]);
  await until(async () => { const t = await act(); return t.title === 'Find' && !t.loading; }, 'page');
}

// Screenshot: each view captured on its own (capturePage leaves the child views out), then stacked.
async function shot(g, name) {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const layers = await until(() => g.app.evaluate(async ({ BrowserWindow, screen }) => {
    try {
      const w = BrowserWindow.getAllWindows()[0];
      w.show(); w.focus();
      const f = screen.getPrimaryDisplay().scaleFactor;
      const out = [{ png: (await w.webContents.capturePage()).toPNG().toString('base64'), x: 0, y: 0 }];
      for (const v of w.contentView.children) { const b = v.getBounds(); out.push({ png: (await v.webContents.capturePage()).toPNG().toString('base64'), x: Math.round(b.x * f), y: Math.round(b.y * f) }); }
      return { out, w: Math.round(w.getContentSize()[0] * f), h: Math.round(w.getContentSize()[1] * f) };
    } catch { return null; }
  }), 'layers captured');
  const files = layers.out.flatMap((l, i) => { const f = path.join(os.tmpdir(), `guppy-find-layer${i}.png`); fs.writeFileSync(f, Buffer.from(l.png, 'base64')); return [f, l.x, l.y]; });
  execFileSync('powershell', ['-NoProfile', '-File', path.join(__dirname, '..', 'helpers', 'compose.ps1'), path.join(SHOTS_DIR, name), layers.w, layers.h, ...files]);
}

test('Find in page: Ctrl+F bar, counter, next/previous, Escape, geometry and clicks', { timeout: 180000 }, async () => {
  const srv = http.createServer((_q, res) => { res.setHeader('content-type', 'text/html'); res.end(PAGE); });
  await new Promise((r) => srv.listen(0, r));
  const url = `http://localhost:${srv.address().port}/`;
  const g = await launchApp();
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await openTab(g, win, url);
    const { inOverlay, inPage, key, type, count, overlayBounds, pageFocused } = tools(g);

    // Click in the page first so the keyboard focus is in it, then Ctrl+F opens the bar.
    await g.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://localhost')); wc.focus(); });
    await key('page', 'F', ['control']);
    await until(async () => (await inOverlay("document.activeElement.id")) === 'q', 'bar open with focused field');
    assert.strictEqual(await inOverlay("document.querySelector('[role=search]') !== null && !!document.querySelector('[role=search]').getAttribute('aria-label')"), true);
    assert.strictEqual(await inOverlay("document.getElementById('count').getAttribute('aria-live')"), 'polite');
    // The overlay is exactly the bar, top right of the content area.
    const { bounds, content, n } = await overlayBounds();
    assert.strictEqual(n, 2, 'tab view + overlay');
    assert.deepStrictEqual([bounds.width, bounds.height, bounds.y], [360, 44, 88]);
    assert.strictEqual(bounds.x + bounds.width, content[0] - 24);

    // Typing searches; Enter = next, Shift+Enter = previous (the page scrolls to the match).
    await type('guppy');
    await until(async () => (await count()) === '1 of 3', '1 of 3');
    assert.strictEqual(await inOverlay("document.activeElement.id"), 'q', 'the field keeps the focus while searching');
    await key('overlay', 'Enter');
    await until(async () => (await count()) === '2 of 3', '2 of 3');
    await key('overlay', 'Enter');
    await until(async () => (await count()) === '3 of 3', '3 of 3');
    await until(async () => (await inPage('window.scrollY')) > 4000, 'page scrolled to the third match');
    await key('overlay', 'Enter', ['shift']);
    await until(async () => (await count()) === '2 of 3', 'back to 2 of 3');
    await key('overlay', 'Enter', ['shift']);
    await until(async () => (await count()) === '1 of 3', 'back to 1 of 3');
    // The buttons do the same.
    await inOverlay("document.getElementById('next').click()");
    await until(async () => (await count()) === '2 of 3', 'next button');
    await inOverlay("document.getElementById('prev').click()");
    await until(async () => (await count()) === '1 of 3', 'previous button');

    // Ctrl+F on the open bar (focus in the bar) selects the field again.
    await inOverlay("(() => { const q = document.getElementById('q'); q.setSelectionRange(5, 5); })()");
    await key('overlay', 'F', ['control']);
    await until(async () => inOverlay("(() => { const q = document.getElementById('q'); return q.selectionStart === 0 && q.selectionEnd === 5; })()"), 'text selected again');
    assert.strictEqual((await overlayBounds()).n, 2, 'still one bar');

    // No result: "0 of 0".
    await type('zzzz');
    await until(async () => (await count()) === '0 of 0', '0 of 0');

    // Screenshot of the bar over the page (window capture, child views included).
    await inOverlay("(() => { const q = document.getElementById('q'); q.value = ''; q.select(); })()");
    await type('guppy');
    await until(async () => (await count()) === '1 of 3', 'again 1 of 3');
    await shot(g, 'find-bar.png');

    // Escape closes: overlay gone, highlight cleared, focus back in the page.
    await key('overlay', 'Escape');
    await until(async () => (await overlayBounds()).n === 1, 'overlay removed');
    await until(pageFocused, 'focus back in the page');
    assert.strictEqual(await inPage("window.getSelection().toString()"), '', 'selection cleared');
    assert.strictEqual(await inOverlay('1'), undefined, 'overlay destroyed');

    // The close button does the same; a click on the page beside the bar reaches the page.
    await key('page', 'F', ['control']);
    await until(async () => (await inOverlay("document.activeElement.id")) === 'q', 'bar reopened');
    await inOverlay("document.getElementById('close').click()");
    await until(async () => (await overlayBounds()).n === 1, 'closed by the button');
    await key('page', 'F', ['control']);
    await until(async () => (await inOverlay("document.activeElement.id")) === 'q', 'bar reopened again');
    const sent = await g.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://localhost')); for (const t of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type: t, x: 60, y: 320, button: 'left', clickCount: 1 }); return true; });
    assert.ok(sent);
    await until(async () => (await inPage('document.title')) === 'clicked', 'click reached the page');
    const b = (await overlayBounds()).bounds;
    assert.ok(b.x > 150 && b.height === 44, 'the free part of the page is not covered by the overlay');
  } finally {
    await g.close();
    srv.close();
  }
});

const CASE_PAGE = '<title>Find</title><body style="margin:0"><p>Guppy and guppy</p><a id=l href="/next">go</a>';

test('Find in page: match case, tab/navigation/reload/close, resize, keyboard, empty field', { timeout: 240000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(q.url === '/next' ? '<title>Next</title>next' : CASE_PAGE); });
  await new Promise((r) => srv.listen(0, r));
  const url = `http://localhost:${srv.address().port}/`;
  const g = await launchApp({ language: 'fr' });
  try {
    const win = await g.app.firstWindow();
    await win.waitForLoadState('load');
    await openTab(g, win, url);
    const { inOverlay, inPage, key, type, count, overlayBounds } = tools(g);
    const open = async () => { await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('http://localhost')).focus()); await key('page', 'F', ['control']); await until(async () => (await inOverlay('document.activeElement.id')) === 'q', 'bar open'); };
    const closed = () => until(async () => (await overlayBounds()).n === 1, 'bar closed');
    const pressed = () => inOverlay("document.getElementById('case').getAttribute('aria-pressed')");
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());

    // Match case: "guppy" counts both words, then only the lowercase one; the choice survives closing the bar.
    await open();
    assert.strictEqual(await pressed(), 'false');
    await type('guppy');
    await until(async () => (await count()) === '1 sur 2', 'insensitive: 2 matches');
    await inOverlay("document.getElementById('case').click()");
    await until(async () => (await count()) === '1 sur 1', 'match case: 1 match');
    assert.strictEqual(await pressed(), 'true');
    await inOverlay("(() => { const q = document.getElementById('q'); q.value = ''; q.select(); })()");
    await type('Guppy');
    await until(async () => (await count()) === '1 sur 1', 'Guppy: 1 match');
    await key('overlay', 'Escape');
    await closed();
    await open();
    assert.strictEqual(await pressed(), 'true', 'the option is kept while the window lives');
    await type('guppy');
    await until(async () => (await count()) === '1 sur 1', 'still match case after reopening');
    await shot(g, 'find-bar-fr.png');

    // Keyboard: Tab goes field → options → buttons, Shift+Tab goes back; focus is visible.
    const focus = () => inOverlay('(() => { const e = document.activeElement; return e.id + (e.matches(":focus-visible") ? "+visible" : ""); })()');
    for (const id of ['case', 'prev', 'next', 'close']) { await key('overlay', 'Tab'); await until(async () => (await focus()) === `${id}+visible`, `Tab reaches ${id}`); }
    for (const id of ['next', 'prev', 'case', 'q']) { await key('overlay', 'Tab', ['shift']); await until(async () => (await focus()).startsWith(id), `Shift+Tab reaches ${id}`); }
    await key('overlay', 'Tab'); // on the option: Space toggles it
    await key('overlay', ' ');
    await until(async () => (await pressed()) === 'false', 'Space toggles the option');
    await until(async () => (await count()) === '1 sur 2', 'insensitive again');

    // Empty field: counter and highlight cleared.
    await inOverlay("document.getElementById('q').focus(); document.getElementById('q').select()");
    await key('overlay', 'Backspace');
    await until(async () => (await count()) === '', 'counter cleared');
    assert.strictEqual(await inPage('window.getSelection().toString()'), '');

    // Reload and navigation close the bar and clear the highlight.
    await type('guppy');
    await until(async () => (await count()) === '1 sur 2', 'searching again');
    await key('page', 'F5');
    await closed();
    await open();
    await type('guppy');
    await until(async () => (await count()) !== '', 'result before navigating');
    await inPage("document.getElementById('l').click()");
    await closed();
    assert.strictEqual(await inPage('window.getSelection().toString()'), '');
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Next', 'navigated');
    await win.evaluate((id) => window.guppy.tabs.action(id, 'back'), (await tabs()).find((t) => t.active).id);
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Find', 'back on the page');

    // Resize, maximize, full screen: the bar follows the right edge; at 600x400 it is entirely visible.
    await open();
    const inside = async () => { const { bounds: b, content: c } = await overlayBounds(); return b.x >= 0 && b.y >= 0 && b.x + b.width === c[0] - 24 && b.y + b.height <= c[1]; };
    const winDo = (code) => g.app.evaluate(({ BrowserWindow }, c) => { const w = BrowserWindow.getAllWindows()[0]; return eval(c); }, code);
    await winDo('w.setSize(600, 400)');
    await until(async () => (await winDo('w.getContentSize()'))[0] <= 600 && await inside(), 'bar placed at 600x400');
    assert.ok((await overlayBounds()).bounds.width <= 360);
    await winDo('w.maximize()');
    await until(async () => (await winDo('w.isMaximized()')) && await inside(), 'bar placed when maximized');
    await winDo('w.unmaximize()');
    await until(async () => !(await winDo('w.isMaximized()')) && await inside(), 'bar placed after restore');
    await winDo('w.setFullScreen(true)');
    await until(async () => (await winDo('w.isFullScreen()')) && await inside(), 'bar placed in full screen');
    await winDo('w.setFullScreen(false)');
    await until(async () => !(await winDo('w.isFullScreen()')) && await inside(), 'bar placed after full screen');

    // Switching tab closes the bar; closing the active tab with the bar open is harmless.
    await win.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await closed();
    const first = (await tabs()).find((t) => t.title === 'Find');
    await win.evaluate((id) => window.guppy.tabs.activate(id), first.id);
    await open();
    await win.evaluate((id) => window.guppy.tabs.close(id), first.id);
    await closed();
    assert.strictEqual((await tabs()).length, 1);
    assert.strictEqual(await win.evaluate(() => document.title !== undefined), true, 'the window answers');
    // The next search still works on the remaining tab.
    await g.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://home')).focus());
    await g.app.evaluate(({ webContents }) => { const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('guppy://home')); for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: 'F', modifiers: ['control'] }); });
    await until(async () => (await overlayBounds()).n === 2, 'bar opens on the remaining tab');
  } finally {
    await g.close();
    srv.close();
  }
});
