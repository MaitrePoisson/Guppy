// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + label);
    await sleep(100);
  }
}

const themeOf = (page) => page.evaluate(() => document.documentElement.dataset.theme);

test('theme: settings_set changes data-theme live on the interface and on an open internal page, and a restart keeps it', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-e2e-'));
  let g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    assert.equal(await themeOf(g.ui), 'light');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const page = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    await until(async () => (await themeOf(page)) === 'light', 'light settings page');

    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await until(async () => (await themeOf(g.ui)) === 'dark', 'interface turns dark');
    await until(async () => (await themeOf(page)) === 'dark', 'settings page turns dark');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).theme, 'dark');

    await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { window.__themeAtDcl = document.documentElement.dataset.theme; }));
    await page.reload();
    await until(async () => (await page.evaluate(() => window.__themeAtDcl)) === 'dark', 'theme at DOMContentLoaded');
    await g.close();

    g = await launchApp({ userDataDir: dir, language: 'en' });
    assert.equal(await themeOf(g.ui), 'dark');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const history = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/history')), 'history page');
    await until(async () => (await themeOf(history)) === 'dark', 'a new internal page opens dark');
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'light' }));
    await until(async () => (await themeOf(g.ui)) === 'light' && (await themeOf(history)) === 'light', 'back to light');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('theme: a new profile is light even when the system asks for dark, on the window, a guppy page and a small window', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Probe</title><p>probe</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    const dark = async (page) => {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await sleep(200);
      return page.evaluate(() => ({ asked: matchMedia('(prefers-color-scheme: dark)').matches, theme: document.documentElement.dataset.theme, scheme: getComputedStyle(document.documentElement).colorScheme, bg: getComputedStyle(document.body).backgroundColor }));
    };
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('theme_get')), 'light');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${server.address().port}/`);
    await sleep(700);
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' })), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    const pages = { window: g.ui, home: await g.page('guppy.localhost/home'), find };
    for (const [name, page] of Object.entries(pages)) {
      const seen = await dark(page);
      assert.deepEqual([seen.asked, seen.theme, seen.scheme], [true, 'light', 'light'], name);
      const [r, gr, b] = seen.bg.match(/\d+/g).map(Number);
      assert.ok(r + gr + b > 600 || seen.bg === 'rgba(0, 0, 0, 0)', `${name} background ${seen.bg}`);
    }
    const css = [fs.readFileSync(path.join(__dirname, '..', '..', 'styles.css'), 'utf8'), ...fs.readdirSync(path.join(__dirname, '..', '..', 'src', 'theme')).filter((f) => f.endsWith('.css')).map((f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'theme', f), 'utf8'))].join('\n');
    assert.equal(/prefers-color-scheme/.test(css), false);
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
});

test('theme: the two embedded fonts load on the window, a guppy page and a small window with no CSP violation and no network request', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Probe</title><p>probe</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${server.address().port}/`);
    await sleep(700);
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' })), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    const home = await g.page('guppy.localhost/home');
    const probe = async (page) => {
      await page.evaluate(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
      return page.evaluate(async () => {
        const faces = await Promise.all(['Fraunces', 'Figtree'].map((f) => document.fonts.load(`16px "${f}"`)));
        const fetched = performance.getEntriesByType('resource').filter((e) => /\.woff2/.test(e.name)).map((e) => new URL(e.name).origin);
        return { loaded: faces.map((f) => f.length), checked: ['Fraunces', 'Figtree'].map((f) => document.fonts.check(`16px "${f}"`)), foreign: fetched.filter((o) => o !== location.origin), violations: window.__csp, stack: getComputedStyle(document.body).fontFamily };
      });
    };
    for (const [name, page] of Object.entries({ window: g.ui, home, find })) {
      const seen = await probe(page);
      assert.deepEqual(seen.loaded, [1, 1], name);
      assert.deepEqual(seen.checked, [true, true], name);
      assert.deepEqual([seen.foreign, seen.violations], [[], []], name);
      assert.match(seen.stack, /Figtree.*system-ui/, name);
    }
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
});

test('theme: the icon sprite draws through <use> on the window, a guppy page and a small window with no CSP violation', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Probe</title><p>probe</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${server.address().port}/`);
    await sleep(700);
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' })), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    const home = await g.page('guppy.localhost/home');
    const sprites = { window: 'src/theme/icons.svg', home: 'icons.svg', find: '../theme/icons.svg' };
    for (const [name, page] of Object.entries({ window: g.ui, home, find })) {
      await page.evaluate(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
      await page.evaluate((href) => {
        const box = document.createElement('div');
        box.id = 'icon-probe';
        box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:99999;display:flex;gap:8px;background:#fff;padding:8px;color:#000';
        box.innerHTML = `<svg id="probe-a" width="64" height="64"><use href="${href}#i-shield"/></svg><svg id="probe-b" width="64" height="64"><use href="${href}#i-nothing"/></svg>`;
        document.body.append(box);
      }, sprites[name]);
      await sleep(600);
      const [drawn, empty] = await page.evaluate(() => ['probe-a', 'probe-b'].map((id) => Math.round(document.getElementById(id).getBBox().width)));
      assert.ok(drawn > 10 && empty === 0, `${name}: the shield is drawn (${drawn}, ${empty})`);
      const seen = await page.evaluate(() => ({ violations: window.__csp, entries: performance.getEntriesByType('resource').filter((e) => /icons\.svg/.test(e.name)).map((e) => new URL(e.name).origin) }));
      assert.deepEqual(seen.violations, [], name);
      for (const origin of seen.entries) assert.equal(origin, await page.evaluate(() => location.origin), name);
    }
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
});

function auditInPage(widthLabel) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (css) => {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  };
  const over = (top, bottom) => {
    const a = top[3] + bottom[3] * (1 - top[3]);
    return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / a).concat(a);
  };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const backdrop = (el) => {
    let color = [255, 255, 255, 1];
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.push(e);
    for (const e of chain.reverse()) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none') return null;
      color = over(rgba(s.backgroundColor), color);
    }
    return color;
  };
  const opacity = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o; };
  const visible = (el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && s.visibility === 'visible' && r.width > 0 && r.height > 0 && !el.closest('.sr-only,[hidden]'); };
  const name = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''));
  const bad = [];
  const test = (el, fg, bg, need, what) => {
    if (!bg) return;
    const o = opacity(el);
    const color = over([fg[0], fg[1], fg[2], fg[3] * o], bg);
    const r = ratio(color, bg);
    if (r < need) bad.push(`${name(el)} ${what} ${r.toFixed(2)} < ${need} ("${(el.textContent || el.placeholder || '').trim().slice(0, 24)}")`);
  };
  for (const el of document.querySelectorAll('body *')) {
    if (!visible(el) || el.closest(':disabled,[aria-disabled="true"]')) continue;
    const s = getComputedStyle(el);
    const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['checkbox', 'radio', 'hidden'].includes(el.type);
    if (own || (field && (el.value || el.placeholder))) {
      const bg = backdrop(el);
      if (field && !el.value && el.placeholder) test(el, rgba(getComputedStyle(el, '::placeholder').color), bg, 4.5, 'placeholder');
      else test(el, rgba(s.color), bg, big ? 3 : 4.5, 'text');
    }
    if (field || el.matches('.btn-secondary')) {
      const parentBg = backdrop(el.parentElement);
      const w = parseFloat(s.borderTopWidth);
      if (!w) bad.push(`${name(el)} has no border`);
      else test(el, rgba(s.borderTopColor), parentBg, 3, 'border');
    }
  }
  const focusable = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,[tabindex="0"]')].filter((e) => visible(e) && !e.disabled).slice(0, 4);
  for (const el of focusable) {
    el.focus({ focusVisible: true });
    const s = getComputedStyle(el.matches('.check') ? el.closest('.check-row') || el : el);
    if (s.outlineStyle === 'none' || !parseFloat(s.outlineWidth)) bad.push(`${name(el)} shows no focus ring`);
    else test(el, rgba(s.outlineColor), backdrop(el.parentElement), 3, 'focus ring');
    el.blur();
  }
  const root = document.documentElement;
  const wide = root.scrollWidth > root.clientWidth || document.body.scrollWidth > root.clientWidth;
  if (wide) bad.push(`horizontal overflow ${root.scrollWidth} > ${root.clientWidth}`);
  for (const id of ['tabbar', 'toolbar', 'bookmarks-bar']) {
    const bar = document.getElementById(id);
    if (bar && bar.scrollWidth > bar.clientWidth) bad.push(`#${id} overflows ${bar.scrollWidth} > ${bar.clientWidth}`);
  }
  return { theme: root.dataset.theme, bad, width: widthLabel };
}

for (const theme of ['light', 'dark']) test(`theme: every surface is readable and fits 360, 600 and 1100 px in the ${theme} theme`, { timeout: 480000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-all-'));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme, themeChosen: true, bookmarksBar: true }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([
    { id: 'b1', type: 'bookmark', title: 'Guppy docs', url: 'https://example.test/docs', parentId: null, addedAt: 1 },
    { id: 'f1', type: 'folder', title: 'Reading', parentId: null, addedAt: 2 },
    { id: 'b2', type: 'bookmark', title: 'Fish care', url: 'https://example.test/fish', parentId: 'f1', addedAt: 3 },
  ]));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([
    { id: 'h1', title: 'Water chemistry', url: 'https://example.test/water', visitedAt: now },
    { id: 'h2', title: 'Tank cycling', url: 'https://example.test/cycle', visitedAt: now - 86400000 },
  ]));
  fs.writeFileSync(path.join(dir, 'downloads.json'), JSON.stringify([
    { id: 'd1', name: 'report.pdf', url: 'https://example.test/report.pdf', savePath: path.join(dir, 'report.pdf'), totalBytes: 2048, receivedBytes: 2048, state: 'completed', startedAt: now - 5000, endedAt: now - 4000 },
    { id: 'd2', name: 'broken.zip', url: 'https://example.test/broken.zip', savePath: path.join(dir, 'broken.zip'), totalBytes: 4096, receivedBytes: 100, state: 'interrupted', startedAt: now - 3000, endedAt: now - 2000 },
  ]));
  const html = (body) => `<!doctype html><title>Probe</title><body>${body}</body>`;
  const server = http.createServer((request, response) => {
    if (request.url === '/auth') {
      if (request.headers.authorization) { response.setHeader('content-type', 'text/html'); return response.end(html('signed in')); }
      response.writeHead(401, { 'www-authenticate': 'Basic realm="Guppy Realm"' });
      return response.end();
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.url.startsWith('/article') ? html(`<article><h1>Keeping guppies</h1>${'<p>The guppy is a small, lively freshwater fish that adapts to many conditions. Keepers value it for its bright tail and its steady temperament. </p>'.repeat(12)}</article>`) : html('<p>probe</p>'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  const failures = [];
  const shot = (name, page) => g.screenshot(`theme-${theme}-${name}`, page);
  const audit = async (name, page, { shoot = true, widths = [360, 600, 1100] } = {}) => {
    if (shoot) await shot(name, page).catch((e) => failures.push(`${name}: screenshot failed (${e.message.split('\n')[0]})`));
    const cdp = await page.context().newCDPSession(page);
    try {
      for (const width of widths) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
        await sleep(300);
        const result = await page.evaluate(auditInPage, width);
        if (result.theme !== theme) failures.push(`${name}@${width}: data-theme is ${result.theme}`);
        for (const line of result.bad) failures.push(`${name}@${width}: ${line}`);
      }
    } finally {
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await cdp.detach().catch(() => {});
    }
  };
  const open = async (url, part) => {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
    const page = await until(() => g.pages().filter((p) => p.url().includes(part)).at(-1), 'page ' + part);
    await sleep(500);
    return page;
  };
  try {
    await audit('home', await g.page('guppy.localhost/home'));
    for (const name of ['settings', 'history', 'downloads', 'bookmarks']) await audit(name, await open('guppy://' + name, `guppy.localhost/${name}`));

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/');
    const probe = await until(() => g.pages().find((p) => p.url() === base + '/'), 'probe page');
    await sleep(500);
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' })), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    await sleep(500);
    await audit('find', find);
    await find.keyboard.press('Escape');

    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+k' })), true);
    await audit('palette', await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'palette'));
    await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+k' }));

    const ask = probe.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'stream', (e) => e.name)`);
    const prompt = await until(() => g.pages().find((p) => p.url().includes('permission.html')), 'permission prompt');
    await sleep(500);
    await audit('permission', prompt);
    const [pending] = await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_permission_list'));
    await g.ui.evaluate((id) => window.__TAURI__.core.invoke('test_permission_answer', { id, answer: 'block' }), pending.id);
    await ask;

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/auth');
    const dialog = await until(() => g.pages().find((p) => p.url().includes('auth.html')), 'auth dialog');
    await sleep(500);
    await audit('auth', dialog);
    await dialog.evaluate(() => document.getElementById('cancel')?.click());

    await audit('welcome', await open('guppy://welcome', 'guppy.localhost/welcome'));

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), 'http://127.0.0.1:1/');
    await audit('error', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page'));

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article');
    await until(() => g.pages().find((p) => p.url() === base + '/article'), 'article page');
    await sleep(700);
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+alt+r' })), true);
    await audit('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page'));

    await audit('interface', g.ui);
    await g.ui.focus('#omnibox');
    await g.ui.fill('#omnibox', 'water chemistry guide');
    await audit('omnibox', g.ui, { shoot: false });
    await g.ui.keyboard.press('Escape');

    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_private_window')), 2);
    const privateUi = await until(async () => {
      for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
        if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === 2) return page;
      }
      return null;
    }, 'private window interface');
    await audit('private-interface', privateUi);
    await audit('private', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/private')), 'private page'));
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

test('theme: entrance animations are short and compositor-only, nothing runs forever but the loading spinner, and reduced motion cuts every duration to 0.01 ms', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Probe</title><p>probe</p>'); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const g = await launchApp({ language: 'en' });
  const scan = (page) => page.evaluate(() => {
    const seconds = (list) => list.split(',').map((v) => (v.trim().endsWith('ms') ? parseFloat(v) / 1000 : parseFloat(v)));
    const names = new Set();
    const out = { names: [], long: [], infinite: [], inline: document.querySelectorAll('[style]').length, keyframes: [] };
    for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) if (rule.type === CSSRule.KEYFRAMES_RULE) {
      const props = new Set();
      for (const frame of rule.cssRules) for (const p of frame.style) props.add(p);
      out.keyframes.push(rule.name + ':' + [...props].sort().join('+'));
    }
    for (const el of document.querySelectorAll('*')) for (const pseudo of [null, '::before', '::after']) {
      const s = getComputedStyle(el, pseudo);
      const sel = el.tagName.toLowerCase() + '.' + el.className;
      if (s.animationName !== 'none') { s.animationName.split(',').forEach((n) => names.add(n.trim())); if (s.animationIterationCount.includes('infinite')) out.infinite.push(sel); }
      const longest = Math.max(...seconds(s.animationDuration), ...seconds(s.transitionDuration), 0);
      if (longest > 0.2) out.long.push(sel + ' ' + longest);
      out.max = Math.max(out.max || 0, longest);
    }
    out.names = [...names];
    return out;
  });
  try {
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `http://127.0.0.1:${server.address().port}/`);
    await until(() => g.ui.evaluate(() => !document.getElementById('star').disabled), 'star enabled');
    await g.ui.evaluate(() => window.guppy.bookmarks.toggle());
    await until(() => g.ui.evaluate(() => document.getElementById('star').classList.contains('on')), 'bookmarked');
    const home = await g.page('guppy.localhost/home');
    await home.reload();
    await until(() => home.evaluate(() => document.querySelector('.fav')), 'bookmark card on the home page');
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' })), true);
    const find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    const pages = { window: g.ui, home, settings, find };

    const seen = {};
    for (const [name, page] of Object.entries(pages)) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      seen[name] = await scan(page);
      assert.deepEqual(seen[name].long.filter((s) => !/spinner/.test(s)), [], `${name}: nothing runs longer than 200 ms`);
      assert.equal(seen[name].inline, 0, `${name}: no generated style attribute`);
      assert.deepEqual(seen[name].infinite.filter((s) => !/spinner/.test(s)), [], `${name}: only the spinner is endless`);
      for (const frames of seen[name].keyframes) assert.match(frames, /^[\w-]+:((transform|opacity)\+?)+$/, `${name}: compositor properties only`);
    }
    assert.ok(seen.window.names.includes('gp-tab-in'), 'a new tab opens with gp-tab-in');
    assert.ok(seen.window.names.includes('gp-swim'), 'the bookmarked star swims');
    assert.ok(seen.home.names.includes('gp-rise') && seen.settings.names.includes('gp-rise'), 'cards rise');

    const press = await g.ui.evaluate(() => { const s = getComputedStyle(document.getElementById('newtab')); return s.transitionProperty + '|' + s.transitionDuration; });
    assert.match(press, /transform/);

    for (const [name, page] of Object.entries(pages)) {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const reduced = await until(async () => { const r = await scan(page); return r.max <= 0.00001 ? r : null; }, `${name}: reduced motion applied`, 5000);
      assert.ok(reduced.max <= 0.00001, `${name}: ${reduced.max}`);
      await page.emulateMedia({ reducedMotion: null });
    }
  } finally {
    await g.close();
    server.closeAllConnections();
    server.close();
  }
});
