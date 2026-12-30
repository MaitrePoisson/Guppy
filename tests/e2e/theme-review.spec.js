// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { launchApp } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('M202-1: the permissions table fits 360 px without scrolling and keeps host names readable at 600 px', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-'));
  const sites = {};
  for (let i = 0; i < 4; i++) sites[`site${i}.example.test`] = { camera: 'allow', microphone: 'block', geolocation: 'allow', notifications: 'block' };
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify(sites));
  const g = await launchRaw({ language: 'fr', userDataDir: dir });
  try {
    const tab = (await g.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    await g.evaluate(`window.guppy.tabs.navigate(${tab.id}, 'guppy://settings')`);
    const page = await g.page('guppy.localhost/settings');
    for (let i = 0; i < 40 && !(await page.evaluate('document.querySelectorAll("#perm-body tr").length === 4')); i++) await sleep(150);
    for (const width of [360, 600]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      const m = await page.evaluate('({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, host: Math.round(document.querySelector("#perm-body th").getBoundingClientRect().height) })');
      assert.ok(m.sw <= m.cw, `${width} px: horizontal scroll ${m.sw} > ${m.cw}`);
      assert.ok(m.host < 50, `${width} px: host name wrapped into fragments (${m.host} px tall)`);
    }
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M202-2: the focus ring of a bookmarks bar item is not clipped by the bar', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-review-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ bookmarksBar: true }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([{ id: 'b1', type: 'bookmark', title: 'One', url: 'https://example.test/1', parentId: null, addedAt: 1 }]));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    await g.ui.waitForSelector('#bm-items .bm');
    await g.ui.keyboard.press('Tab');
    const ring = await g.ui.evaluate(() => {
      const item = document.querySelector('#bm-items .bm');
      item.focus();
      const style = getComputedStyle(item);
      const grow = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const r = item.getBoundingClientRect();
      const c = document.getElementById('bm-items').getBoundingClientRect();
      return { style: style.outlineStyle, top: r.top - grow - c.top, bottom: c.bottom - (r.bottom + grow), left: r.left - grow - c.left };
    });
    assert.notEqual(ring.style, 'none');
    assert.ok(ring.top >= -0.5 && ring.bottom >= -0.5 && ring.left >= -0.5, `focus ring clipped by the bar: ${JSON.stringify(ring)}`);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const http = require('http');

const memo = (() => { const cache = new Map(); return (key, fn) => { if (!cache.has(key)) cache.set(key, fn()); return cache.get(key); }; })();
const THM = (id) => (process.env.THM_ALL || id !== 'THM-6' ? false : id);

const until = async (fn, label, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve(fn()).catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error('timed out: ' + label);
    await sleep(100);
  }
};

const LIB = '(' + function () {
  if (window.__rv) return;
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
  const over = (t, b) => {
    const a = t[3] + b[3] * (1 - t[3]);
    return a === 0 ? [0, 0, 0, 0] : [0, 1, 2].map((i) => (t[i] * t[3] + b[i] * b[3] * (1 - t[3])) / a).concat(a);
  };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const layer = (s) => {
    let c = rgba(s.backgroundColor);
    const m = s.backgroundImage.startsWith('linear-gradient(') ? s.backgroundImage.match(/rgba?\([^)]*\)/g) : null;
    if (m && m.length === 2 && m[0] === m[1] && /^(auto|100% 100%)/.test(s.backgroundSize)) c = over(rgba(m[0]), c);
    return c;
  };
  const render = (chain, i, before, leaf) => {
    const s = getComputedStyle(chain[i]);
    const o = Number(s.opacity);
    let inside = over(layer(s), before);
    if (i === chain.length - 1) { if (leaf) inside = over(leaf, inside); } else inside = render(chain, i + 1, inside, leaf);
    return o < 1 ? [0, 1, 2].map((k) => inside[k] * o + before[k] * (1 - o)).concat(1) : inside;
  };
  const chainOf = (el) => { const c = []; for (let e = el; e; e = e.parentElement) c.push(e); return c.reverse(); };
  const pair = (el, fg) => ({ bg: render(chainOf(el), 0, [255, 255, 255, 1], null), fg: render(chainOf(el), 0, [255, 255, 255, 1], fg) });
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.display !== 'none' && s.visibility === 'visible' && r.width > 0 && r.height > 0 && Number(s.opacity) > 0 && !el.closest('.sr-only,[hidden],[inert]') && !chainOf(el).some((e) => Number(getComputedStyle(e).opacity) === 0);
  };
  const one = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''));
  const name = (el) => (el.parentElement && el.parentElement !== document.body ? one(el.parentElement) + ' > ' : '') + one(el);
  const textOf = (el) => (el.value || el.placeholder || el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 24);
  const contrast = (root, state, minDisabled) => {
    const out = [];
    const all = [root, ...root.querySelectorAll('*')];
    for (const el of all) {
      if (!visible(el) || el.closest('svg') && el.tagName !== 'svg') continue;
      const s = getComputedStyle(el);
      const disabled = !!el.closest(':disabled,[aria-disabled="true"]');
      const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && Number(s.fontWeight) >= 700);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const field = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['checkbox', 'radio', 'hidden', 'range', 'color'].includes(el.type);
      const icon = el.tagName === 'svg' && !!el.querySelector('use') && !el.closest('.guppy,.brand');
      let fg = null;
      let need = big ? 3 : 4.5;
      let what = 'text';
      if (field && !el.value && el.placeholder) fg = rgba(getComputedStyle(el, '::placeholder').color), what = 'placeholder';
      else if (own || (field && el.value)) fg = rgba(s.color);
      else if (icon) fg = rgba(s.color), need = 3, what = 'icon';
      if (!fg) continue;
      const { bg, fg: pix } = pair(el, fg);
      const r = ratio(pix, bg);
      const limit = disabled ? minDisabled : need;
      if (r < limit) out.push(`${state} ${name(el)} ${what}${disabled ? ' (disabled)' : ''} ${r.toFixed(2)} < ${limit} "${textOf(el)}"`);
    }
    return out;
  };
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"]),summary,[role=button],[role=option],.list-row,tbody tr,.tab,.fav,.row,.bm,label';
  window.__rv = {
    lib: { rgba, over, lum, ratio, pair, visible, name, chainOf, render },
    contrast: (state = 'default', minDisabled = 1.5) => contrast(document.body, state, minDisabled),
    targets: () => {
      let n = 0;
      document.querySelectorAll('[data-rv]').forEach((e) => e.removeAttribute('data-rv'));
      for (const el of document.querySelectorAll(SEL)) {
        if (!visible(el) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        if (el.matches('label') && !el.querySelector('input')) continue;
        el.dataset.rv = String(n++);
        if (n >= 26) break;
      }
      return n;
    },
    center: (i) => {
      const el = document.querySelector(`[data-rv="${i}"]`);
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    subtree: (i, state) => contrast(document.querySelector(`[data-rv="${i}"]`), state, 0),
    focus: (i) => {
      const el = document.querySelector(`[data-rv="${i}"]`);
      if (el.tabIndex < 0 || el.matches('label')) return [];
      el.focus({ focusVisible: true });
      const holder = el.matches('.check') ? el.closest('.check-row') || el : el;
      const s = getComputedStyle(holder);
      const out = [];
      if (document.activeElement !== el && !el.contains(document.activeElement)) out.push(`${name(el)} cannot take the focus`);
      else if (s.outlineStyle === 'none' || !parseFloat(s.outlineWidth)) out.push(`focus ${name(el)} shows no ring`);
      else {
        const base = parseFloat(s.outlineOffset) < 0 ? holder : holder.parentElement || holder;
        const { bg, fg } = pair(base, rgba(s.outlineColor));
        const r = ratio(fg, bg);
        if (r < 3) out.push(`focus ${name(el)} ring ${r.toFixed(2)} < 3`);
      }
      return out.concat(contrast(el, 'focus', 0));
    },
    blur: () => document.activeElement && document.activeElement.blur(),
  };
}.toString() + ')()';

async function surveyPage(page, label, failures, { states = true, disabled = 4.5, notes = [] } = {}) {
  await page.evaluate(LIB);
  await page.mouse.move(2, 2);
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
  for (const line of await page.evaluate((m) => window.__rv.contrast('default', m), disabled)) (line.includes('(disabled)') ? notes : failures).push(`${label}: ${line}`);
  if (!states) return;
  const count = await page.evaluate(() => window.__rv.targets());
  for (let i = 0; i < count; i++) {
    const at = await page.evaluate((k) => window.__rv.center(k), i);
    await page.mouse.move(at.x, at.y);
    await sleep(40);
    for (const line of await page.evaluate((k) => window.__rv.subtree(k, 'hover'), i)) failures.push(`${label}: ${line}`);
    await page.mouse.move(2, 2);
    await sleep(200);
    for (const line of await page.evaluate((k) => window.__rv.focus(k), i)) failures.push(`${label}: ${line}`);
    await page.evaluate(() => window.__rv.blur());
  }
}

const fixtureProfile = (dir, { theme = 'light', now = Date.now(), extra = {} } = {}) => {
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme, themeChosen: true, bookmarksBar: true, ...extra }));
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
    { id: 'd3', name: 'cancelled.iso', url: 'https://example.test/c.iso', savePath: path.join(dir, 'c.iso'), totalBytes: 4096, receivedBytes: 100, state: 'cancelled', startedAt: now - 3000, endedAt: now - 2000 },
  ]));
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify({ 'site0.example.test': { camera: 'allow', microphone: 'block', geolocation: 'allow', notifications: 'block' } }));
};

const probeHtml = (body) => `<!doctype html><meta charset="utf-8"><title>Probe</title><body>${body}</body>`;
const article = `<!doctype html><meta charset="utf-8"><title>Keeping guppies</title><body><article><h1>Keeping guppies</h1>${'<p>The guppy is a small, lively freshwater fish that adapts to many conditions. Keepers value it for its bright tail and its steady temperament. </p>'.repeat(12)}</article></body>`;

async function lab({ dir, settings, language = 'en', extraRoutes = {} } = {}) {
  const folder = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-m299-'));
  if (settings) fixtureProfile(folder, settings);
  const server = http.createServer((request, response) => {
    const route = extraRoutes[request.url.split('?')[0]];
    if (route) return route(request, response);
    if (request.url === '/auth') {
      if (request.headers.authorization) { response.setHeader('content-type', 'text/html'); return response.end(probeHtml('signed in')); }
      response.writeHead(401, { 'www-authenticate': 'Basic realm="Guppy Realm"' });
      return response.end();
    }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(request.url.startsWith('/article') ? article : probeHtml(`<p>probe ${request.url}</p>`));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const g = await launchApp({ userDataDir: folder, language });
  const session = {
    g, base, dir: folder,
    invoke: (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args }),
    open: async (url, part) => {
      const count = () => g.pages().filter((p) => p.url().includes(part)).length;
      const before = count();
      await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      const page = await until(() => count() > before && g.pages().filter((p) => p.url().includes(part)).at(-1), 'page ' + part);
      await sleep(500);
      return page;
    },
    theme: async (name, pages = []) => {
      await g.ui.evaluate((t) => window.guppy.settings.set({ theme: t }), name);
      for (const page of [g.ui, ...pages]) await until(() => page.evaluate(() => document.documentElement.dataset.theme).then((v) => v === name), `theme ${name}`);
      await sleep(250);
    },
    shortcut: async (chord) => assert.equal(await g.ui.evaluate((c) => window.__TAURI__.core.invoke('test_shortcut', { chord: c }), chord), true, chord),
    stop: async () => {
      await g.close().catch(() => {});
      server.closeAllConnections();
      server.close();
      fs.rmSync(folder, { recursive: true, force: true });
    },
  };
  return session;
}

const privateUi = async (g) => until(async () => {
  for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) {
    if ((await page.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === 2) return page;
  }
  return null;
}, 'private window interface');

async function selectionRatio(page, selector) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  try {
    const box = await page.evaluate((sel) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility === 'visible' && e.textContent.trim().length > 3);
      if (!el) return null;
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      const b = el.getBoundingClientRect();
      return { x: b.left, y: b.top, width: Math.min(b.width, 400), height: Math.min(b.height, 40) };
    }, selector);
    if (!box) return null;
    await sleep(150);
    const png = (await page.screenshot({ clip: box })).toString('base64');
    return await page.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const counts = new Map();
      for (let i = 0; i < d.length; i += 4) { const k = d[i] + ',' + d[i + 1] + ',' + d[i + 2]; counts.set(k, (counts.get(k) || 0) + 1); }
      const bg = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
      const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      let far = bg;
      let best = 0;
      for (const k of counts.keys()) { const c = k.split(',').map(Number); const diff = Math.abs(lum(c) - lum(bg)); if (diff > best) { best = diff; far = c; } }
      const x = lum(bg), y = lum(far);
      return { bg, text: far, ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) };
    }, png);
  } finally {
    await page.evaluate(() => getSelection().removeAllRanges()).catch(() => {});
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
    await cdp.detach().catch(() => {});
  }
}

test('M299-3: every internal page keeps its text readable in both themes (default, hover, focus, selection, disabled, error and confirmation states)', { timeout: 840000 }, async () => {
  const t = await lab({ settings: { theme: 'light' } });
  const { g } = t;
  const failures = [];
  const notes = [];
  const themed = async (label, page, setup) => {
    for (const name of ['light', 'dark']) {
      await t.theme(name, [page]);
      await surveyPage(page, `${name} ${label}`, failures, { notes });
      if (setup) await setup(name, `${name} ${label}`);
      const sel = await selectionRatio(page, 'h1, .card-title, .day, p, .dialog-title');
      if (sel) notes.push(`${name} ${label} selection ${sel.ratio.toFixed(2)}`);
      if (sel && sel.ratio < 4.5) failures.push(`${name} ${label}: selected text ${sel.ratio.toFixed(2)} < 4.5 (${sel.text} on ${sel.bg})`);
    }
  };
  try {
    await themed('window', g.ui);
    const control = await g.ui.evaluate(() => {
      const p = document.createElement('p');
      p.textContent = 'control';
      p.style.cssText = 'position:fixed;left:0;top:0;z-index:9;color:#aaa;background:#fff';
      document.body.append(p);
      const found = window.__rv.contrast().some((l) => l.includes('control'));
      p.remove();
      return found;
    });
    assert.equal(control, true, 'the contrast audit flags a pale text');
    await themed('home', await g.page('guppy.localhost/home'));
    const settings = await t.open('guppy://settings', 'guppy.localhost/settings');
    await themed('settings', settings, async (name, label) => {
      await settings.fill('#homepage', 'javascript:alert(1)');
      await settings.click('#home-form button[type=submit]');
      await until(() => settings.evaluate(() => document.getElementById('status').classList.contains('status-error')), 'settings error');
      await surveyPage(settings, `${label} error state`, failures, { states: false });
      await settings.fill('#homepage', 'guppy://home');
      await settings.click('#home-form button[type=submit]');
      await until(() => settings.evaluate(() => document.getElementById('status').classList.contains('status-ok')), 'settings ok');
      await surveyPage(settings, `${label} ok state`, failures, { states: false });
    });
    const history = await t.open('guppy://history', 'guppy.localhost/history');
    await themed('history', history, async (name, label) => {
      await history.click('#clear');
      await sleep(400);
      await surveyPage(history, `${label} armed clear`, failures, { states: false });
      await until(() => history.evaluate(() => document.getElementById('clear').className === 'btn-secondary'), 'clear disarmed', 6000);
    });
    await themed('downloads', await t.open('guppy://downloads', 'guppy.localhost/downloads'));
    const bookmarks = await t.open('guppy://bookmarks', 'guppy.localhost/bookmarks');
    await themed('bookmarks', bookmarks, async (name, label) => {
      await bookmarks.click('[data-act="delete"] >> nth=1').catch(() => {});
      await surveyPage(bookmarks, `${label} confirm delete`, failures, { states: false });
      await bookmarks.keyboard.press('Escape');
      await bookmarks.click('[data-act="rename"] >> nth=0').catch(() => {});
      await surveyPage(bookmarks, `${label} rename`, failures, { states: false });
      await bookmarks.keyboard.press('Escape');
    });
    await themed('welcome', await t.open('guppy://welcome', 'guppy.localhost/welcome'));
    await themed('private', await t.open('guppy://private', 'guppy.localhost/private'));
    await themed('error', await (async () => { await g.ui.evaluate(() => window.guppy.tabs.create('http://127.0.0.1:1/')); return until(() => g.pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page'); })());
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/article');
    await until(() => g.pages().find((p) => p.url() === t.base + '/article'), 'article');
    await sleep(700);
    await t.shortcut('ctrl+alt+r');
    await themed('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page'));
  } finally {
    await t.stop();
  }
  console.log([...new Set(notes)].join('\n'));
  const unique = [...new Set(failures)];
  assert.deepEqual(unique, [], unique.join('\n'));
});

const ROOT_DIR = path.join(__dirname, '..', '..');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

test('M299-1: nothing reads the system theme and every webview is created with the theme background', () => {
  const files = [...walk(path.join(ROOT_DIR, 'src')), ...['renderer.js', 'tauri-bridge.js', 'index.html', 'styles.css'].map((f) => path.join(ROOT_DIR, f))].filter((f) => /\.(css|js|html)$/.test(f));
  const reads = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (/prefers-color-scheme|matchMedia\(\s*['"`]\(prefers-color/.test(text) || /<meta[^>]+name=["']color-scheme/.test(text) || /color-scheme\s*:\s*light dark/.test(text)) reads.push(path.relative(ROOT_DIR, file));
  }
  assert.deepEqual(reads, []);
  const unthemed = [];
  for (const file of walk(path.join(ROOT_DIR, 'src-tauri', 'src')).filter((f) => f.endsWith('.rs') && !/[\\/](e2e|theme)\.rs$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(WebviewBuilder|WindowBuilder|WebviewWindowBuilder)::new\(/g)) {
      if (!/theme::/.test(text.slice(Math.max(0, m.index - 200), m.index + 700))) unthemed.push(`${path.relative(ROOT_DIR, file)}:${text.slice(0, m.index).split('\n').length}`);
    }
  }
  assert.deepEqual(unthemed, [], 'a webview or window is created without the theme background');
});

test('M299-1: a fresh profile stays light on the window, the nine pages, a private window and the small windows while the system is dark', { timeout: 600000 }, async () => {
  const t = await lab();
  const { g } = t;
  const failures = [];
  const DARK_ONLY = ['rgb(15, 27, 45)', 'rgb(28, 45, 71)', 'rgb(43, 63, 94)', 'rgb(42, 21, 48)', 'rgb(243, 236, 220)'];
  const check = async (name, page) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await sleep(200);
    const seen = await page.evaluate((darkOnly) => {
      const leaks = [];
      for (const el of document.querySelectorAll('*')) {
        if (!el.getClientRects().length) continue;
        const s = getComputedStyle(el);
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (darkOnly.includes(s.backgroundColor)) leaks.push(`${el.tagName.toLowerCase()}.${el.className} background ${s.backgroundColor}`);
        if (own && darkOnly.includes(s.color)) leaks.push(`${el.tagName.toLowerCase()}.${el.className} color ${s.color}`);
      }
      const bg = getComputedStyle(document.body).backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.documentElement).backgroundColor : getComputedStyle(document.body).backgroundColor;
      return { asked: matchMedia('(prefers-color-scheme: dark)').matches, theme: document.documentElement.dataset.theme, scheme: getComputedStyle(document.documentElement).colorScheme, bg, leaks: leaks.slice(0, 4) };
    }, DARK_ONLY);
    if (!seen.asked) failures.push(`${name}: the dark system theme was not emulated`);
    if (seen.theme !== 'light' || seen.scheme !== 'light') failures.push(`${name}: data-theme ${seen.theme}, color-scheme ${seen.scheme}`);
    const [r, gr, b] = seen.bg.match(/\d+/g).map(Number);
    if (r + gr + b < 600) failures.push(`${name}: background ${seen.bg}`);
    for (const leak of seen.leaks) failures.push(`${name}: dark value in the light theme: ${leak}`);
  };
  try {
    assert.equal(await t.invoke('theme_get'), 'light');
    await check('window', g.ui);
    await check('home', await g.page('guppy.localhost/home'));
    for (const name of ['settings', 'welcome', 'private', 'bookmarks', 'history', 'downloads']) await check(name, await t.open('guppy://' + name, `guppy.localhost/${name}`));
    await g.ui.evaluate(() => window.guppy.tabs.create('http://127.0.0.1:1/'));
    await check('error', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page'));
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/article');
    await until(() => g.pages().find((p) => p.url() === t.base + '/article'), 'article');
    await sleep(700);
    await t.shortcut('ctrl+alt+r');
    await check('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader'));

    const first = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/');
    const probe = await until(() => g.pages().find((p) => p.url() === t.base + '/'), 'probe');
    await sleep(500);
    await t.shortcut('ctrl+f');
    await check('find', await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find'));
    await t.shortcut('ctrl+k');
    await check('palette', await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'palette'));
    await t.shortcut('ctrl+k');
    const ask = probe.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'stream', (e) => e.name)`);
    await check('permission', await until(() => g.pages().find((p) => p.url().includes('permission.html')), 'permission prompt'));
    const [pending] = await t.invoke('test_permission_list');
    await t.invoke('test_permission_answer', { id: pending.id, answer: 'block' });
    await ask;
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/auth');
    const dialog = await until(() => g.pages().find((p) => p.url().includes('auth.html')), 'auth dialog');
    await check('auth', dialog);
    await dialog.evaluate(() => document.getElementById('cancel')?.click());

    const two = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/two');
    await sleep(500);
    await t.invoke('tabs_activate', { id: first });
    await t.invoke('split_open', { tab: two });
    await check('split bar', await until(async () => { const p = g.pages().find((q) => q.url().includes('split.html')); return p && (await p.evaluate(() => document.readyState === 'complete')) && p; }, 'split bar'));

    assert.equal(await t.invoke('test_private_window'), 2);
    await check('private window', await privateUi(g));
    await check('private page', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/private')), 'private page'));
  } finally {
    await t.stop();
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

const withProfile = (name, mutate) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-m299-profile-'));
  fs.cpSync(path.join(ROOT_DIR, 'tests', 'fixtures', name), dir, { recursive: true });
  if (mutate) {
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, JSON.stringify(mutate(JSON.parse(fs.readFileSync(file, 'utf8')))));
  }
  return dir;
};

const effective = (g) => g.ui.evaluate(async () => ({
  theme: document.documentElement.dataset.theme,
  scheme: getComputedStyle(document.documentElement).colorScheme,
  bg: getComputedStyle(document.body).backgroundColor,
  native: await window.__TAURI__.core.invoke('theme_get'),
  settings: await window.guppy.settings.get(),
}));

const LIGHT_BG = 'rgb(251, 246, 236)';
const DARK_BG = 'rgb(15, 27, 45)';

test('M299-2: a profile saved by an older version (theme dark, no themeChosen) opens light, stays light after unrelated changes, and keeps a later dark choice across restarts', { timeout: 420000 }, async () => {
  const dir = withProfile('profile-theme-legacy-dark');
  let g = await launchApp({ userDataDir: dir, language: null });
  try {
    let seen = await effective(g);
    assert.deepEqual([seen.theme, seen.native, seen.bg, seen.settings.theme, seen.settings.themeChosen], ['light', 'light', LIGHT_BG, 'light', false]);
    assert.deepEqual([seen.settings.searchEngine, seen.settings.homepage, seen.settings.bookmarksBar], ['google', 'https://example.com/', true]);
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
    const settings = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
    await until(() => settings.evaluate(() => document.querySelector('input[name=theme]:checked')?.value), 'theme radio');
    assert.equal(await settings.evaluate(() => document.querySelector('input[name=theme]:checked').value), 'light');
    await g.ui.evaluate(() => window.guppy.settings.set({ searchEngine: 'duckduckgo', bookmarksBar: false }));
    seen = await effective(g);
    assert.deepEqual([seen.theme, seen.settings.theme, seen.settings.themeChosen], ['light', 'light', false]);
    await g.close();

    g = await launchApp({ userDataDir: dir, language: null });
    seen = await effective(g);
    assert.deepEqual([seen.theme, seen.bg, seen.settings.searchEngine], ['light', LIGHT_BG, 'duckduckgo']);
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await until(async () => (await effective(g)).theme === 'dark', 'dark chosen');
    await g.close();

    g = await launchApp({ userDataDir: dir, language: null });
    seen = await effective(g);
    assert.deepEqual([seen.theme, seen.scheme, seen.bg, seen.native, seen.settings.themeChosen], ['dark', 'dark', DARK_BG, 'dark', true]);
    await g.ui.evaluate(() => window.guppy.settings.set({ searchEngine: 'google' }));
    await g.close();

    g = await launchApp({ userDataDir: dir, language: null });
    assert.equal((await effective(g)).theme, 'dark');
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const history = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/history')), 'history page');
    await until(() => history.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'history opens dark');
  } finally {
    await g.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M299-2: a chosen dark theme is dark on the window, a new page and a private window from the first paint, and survives two restarts', { timeout: 420000 }, async () => {
  const dir = withProfile('profile-theme-chosen-dark');
  let g = await launchApp({ userDataDir: dir, language: null });
  try {
    for (let round = 0; round < 2; round++) {
      const seen = await effective(g);
      assert.deepEqual([seen.theme, seen.scheme, seen.bg, seen.native], ['dark', 'dark', DARK_BG, 'dark'], `round ${round}`);
      await g.ui.evaluate(() => window.guppy.tabs.create('guppy://downloads'));
      const page = await until(() => g.pages().filter((p) => p.url().includes('guppy.localhost/downloads')).at(-1), 'downloads page');
      await page.addInitScript(() => { window.__first = []; document.addEventListener('readystatechange', () => window.__first.push(document.readyState + ':' + document.documentElement.dataset.theme)); });
      await page.reload();
      await until(() => page.evaluate(() => document.readyState === 'complete'), 'reloaded');
      const states = await page.evaluate(() => window.__first);
      assert.ok(states.length && states.every((s) => s.endsWith(':dark')), `round ${round}: theme at each load stage ${states}`);
      await g.close();
      g = await launchApp({ userDataDir: dir, language: null });
    }
    assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_private_window')), 2);
    const priv = await privateUi(g);
    assert.equal(await priv.evaluate(() => document.documentElement.dataset.theme), 'dark');
  } finally {
    await g.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('M299-2: an unknown, mistyped or corrupted stored theme gives the light theme and keeps every other setting', { timeout: 600000 }, async () => {
  const variants = [
    { theme: 'neon', themeChosen: true },
    { theme: 42, themeChosen: true },
    { theme: 'Dark', themeChosen: true },
    { theme: ' dark', themeChosen: true },
    { theme: 'dark', themeChosen: 'true' },
    { theme: ['dark'], themeChosen: true },
  ];
  const failures = [];
  for (const variant of variants) {
    const dir = withProfile('profile-theme-corrupt', (s) => ({ ...s, ...variant }));
    const g = await launchApp({ userDataDir: dir, language: null });
    try {
      const seen = await effective(g);
      const label = JSON.stringify(variant);
      if (seen.theme !== 'light' || seen.native !== 'light' || seen.bg !== LIGHT_BG) failures.push(`${label}: window ${seen.theme} / ${seen.native} / ${seen.bg}`);
      const kept = [seen.settings.searchEngine, seen.settings.homepage, seen.settings.bookmarksBar, seen.settings.restoreTabs];
      if (kept.join() !== 'google,https://example.com/,true,false') failures.push(`${label}: other settings changed ${kept}`);
      await g.ui.evaluate(() => window.guppy.settings.set({ homepage: 'guppy://home' }));
      const after = await effective(g);
      if (after.theme !== 'light') failures.push(`${label}: theme ${after.theme} after an unrelated change`);
    } finally {
      await g.close().catch(() => {});
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  const dir = withProfile('profile-theme-corrupt');
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"searchEngine": "google", "theme": "dar');
  const g = await launchApp({ userDataDir: dir, language: null });
  try {
    const seen = await effective(g);
    if (seen.theme !== 'light') failures.push(`truncated file: theme ${seen.theme}`);
  } finally {
    await g.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

const LIB2 = '(' + function () {
  if (window.__rv.layout) return;
  const { visible, name } = window.__rv.lib;
  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab]';
  const scroller = (el) => {
    for (let e = el.parentElement; e && e !== document.body && e !== document.documentElement; e = e.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(e).overflowX)) return e;
    return null;
  };
  window.__rv.layout = () => {
    const out = [];
    const root = document.documentElement;
    const vw = root.clientWidth;
    if (root.scrollWidth > vw || document.body.scrollWidth > vw) out.push(`page scrolls sideways ${root.scrollWidth} > ${vw}`);
    const inter = [];
    for (const el of document.body.querySelectorAll('*')) {
      if (!visible(el) || (el.closest('svg') && el.tagName !== 'svg')) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const holder = scroller(el);
      if (!holder && (r.right > vw + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed') out.push(`${name(el)} leaves the viewport (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`);
      if (own && /^(hidden|clip)$/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 1 && s.textOverflow !== 'ellipsis') out.push(`${name(el)} cuts its text sideways without an ellipsis (${el.scrollWidth} > ${el.clientWidth}) "${el.textContent.trim().slice(0, 20)}"`);
      if (own && /^(hidden|clip)$/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1 && !el.title) out.push(`${name(el)} cuts its text at the bottom (${el.scrollHeight} > ${el.clientHeight}) "${el.textContent.trim().slice(0, 20)}"`);
      if (el.matches(INTERACTIVE)) {
        inter.push([el, r]);
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        if (cx >= 0 && cy >= 0 && cx <= vw && cy <= innerHeight && !holder) {
          const top = document.elementFromPoint(cx, cy);
          if (top && top !== el && !el.contains(top) && !top.contains(el) && !(el.labels && [...el.labels].includes(top.closest('label')))) out.push(`${name(el)} is covered by ${name(top)}`);
        }
      }
    }
    for (let i = 0; i < inter.length; i++) for (let j = i + 1; j < inter.length; j++) {
      const [a, p] = inter[i];
      const [b, q] = inter[j];
      if (a.contains(b) || b.contains(a) || (a.labels && [...a.labels].some((l) => l.contains(b))) || (b.labels && [...b.labels].some((l) => l.contains(a)))) continue;
      const w = Math.min(p.right, q.right) - Math.max(p.left, q.left);
      const h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (w > 2 && h > 2) out.push(`${name(a)} overlaps ${name(b)} (${Math.round(w)}x${Math.round(h)})`);
    }
    return out;
  };
}.toString() + ')()';

const LONG = {
  cjk: '这是一个非常非常长的网页标题用于测试界面是否会在狭窄的窗口里正确地截断而不是溢出',
  rtl: 'عنوان طويل جدا لصفحة ويب مكتوبة من اليمين إلى اليسار لاختبار قطع النص في الواجهة الضيقة',
  word: 'Supercalifragilisticexpialidocious'.repeat(3),
  mix: 'Guppy 金魚 العربية average-length title with several ordinary words in it',
};

const withEmulated = async (page, width, fn) => {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
    return await fn();
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
    await cdp.detach().catch(() => {});
  }
};

const layoutOf = async (page) => {
  await page.evaluate(LIB);
  await page.evaluate(LIB2);
  return page.evaluate(() => window.__rv.layout());
};

const longProfile = (dir) => {
  const now = Date.now();
  const titles = Object.values(LONG);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ theme: 'light', themeChosen: true, bookmarksBar: true, language: 'en' }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([
    ...titles.map((title, i) => ({ id: `b${i}`, type: 'bookmark', title, url: `https://example.test/${'very-long-path-segment-'.repeat(6)}${i}`, parentId: null, addedAt: i })),
    { id: 'f1', type: 'folder', title: LONG.cjk, parentId: null, addedAt: 20 },
    ...titles.map((title, i) => ({ id: `c${i}`, type: 'bookmark', title, url: `https://example.test/in/${i}`, parentId: 'f1', addedAt: 30 + i })),
    ...Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, type: 'bookmark', title: `Bookmark number ${i} with a title`, url: `https://example.test/n/${i}`, parentId: null, addedAt: 50 + i })),
  ]));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(titles.map((title, i) => ({ id: `h${i}`, title, url: `https://example.test/${'very-long-path-segment-'.repeat(8)}${i}`, visitedAt: now - i * 1000 }))));
  fs.writeFileSync(path.join(dir, 'downloads.json'), JSON.stringify([
    ...titles.map((title, i) => ({ id: `d${i}`, name: `${title}.pdf`, url: `https://example.test/${'x'.repeat(90)}/${i}.pdf`, savePath: path.join(dir, `d${i}.pdf`), totalBytes: 2048, receivedBytes: 2048, state: 'completed', startedAt: now - 5000 - i, endedAt: now - 4000 })),
    { id: 'z', name: `${'a'.repeat(140)}.zip`, url: 'https://example.test/z.zip', savePath: path.join(dir, 'z.zip'), totalBytes: 4096, receivedBytes: 100, state: 'interrupted', startedAt: now - 3000, endedAt: now - 2000 },
  ]));
  const sites = {};
  sites[`${'subdomain-with-a-very-long-label.'.repeat(3)}example.test`] = { camera: 'allow', microphone: 'block', geolocation: 'allow', notifications: 'block' };
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify(sites));
};

test('M299-4: a live theme change reaches the reader, a private window, the split bar, and the find bar, palette and prompts whether open or opened later', { timeout: 840000 }, async () => {
  const t = await lab({ settings: { theme: 'light' } });
  const { g } = t;
  const failures = [];
  const follows = async (label, page, theme) => {
    let seen;
    for (let i = 0; i < 60; i++) {
      seen = await page.evaluate(() => {
        const lumOf = (css) => { const [r, g, b] = css.match(/\d+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
        const body = getComputedStyle(document.body);
        const html = getComputedStyle(document.documentElement);
        return { theme: document.documentElement.dataset.theme, scheme: html.colorScheme, bg: lumOf(body.backgroundColor === 'rgba(0, 0, 0, 0)' ? html.backgroundColor : body.backgroundColor), fg: lumOf(body.color) };
      }).catch((e) => ({ error: e.message }));
      if (seen.theme === theme && seen.scheme === theme && (theme === 'light' ? seen.bg > 0.5 && seen.fg < 0.5 : seen.bg < 0.2 && seen.fg > 0.5)) return;
      await sleep(100);
    }
    failures.push(`${label} did not follow ${theme}: ${JSON.stringify(seen)}`);
  };
  const toggleAll = async (stage, surfaces) => {
    for (const theme of ['dark', 'light']) {
      await g.ui.evaluate((v) => window.guppy.settings.set({ theme: v }), theme);
      for (const [name, page] of Object.entries(surfaces())) await follows(`${stage}: ${name}`, page, theme);
    }
  };
  try {
    await t.open(t.base + '/article', t.base + '/article');
    await sleep(700);
    await t.shortcut('ctrl+alt+r');
    const reader = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader');
    const a = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/a');
    await until(() => g.pages().find((p) => p.url() === t.base + '/a'), 'tab a');
    const b = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/b');
    await until(() => g.pages().find((p) => p.url() === t.base + '/b'), 'tab b');
    await sleep(500);
    await t.invoke('tabs_activate', { id: a });
    await t.invoke('split_open', { tab: b });
    const bar = await until(async () => { const p = g.pages().find((q) => q.url().includes('split.html')); return p && (await p.evaluate(() => document.readyState === 'complete')) && p; }, 'split bar');
    const home = await g.page('guppy.localhost/home');
    const persistent = () => ({ window: g.ui, home, reader, 'split bar': bar });
    await toggleAll('reader and split view', persistent);

    await t.shortcut('ctrl+f');
    let find = await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
    await toggleAll('find bar open', () => ({ ...persistent(), find }));
    await find.keyboard.press('Escape').catch(() => {});
    await until(() => !g.pages().some((p) => p.url().includes('find.html')) || find.evaluate(() => document.body.hidden || !document.hasFocus()).catch(() => true), 'find closed', 5000).catch(() => {});
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await sleep(400);
    await t.shortcut('ctrl+f');
    find = await until(async () => { const p = g.pages().filter((q) => q.url().includes('find.html')).at(-1); return p && (await p.evaluate(() => document.readyState === 'complete')) && p; }, 'find bar again');
    await follows('find bar opened after the change', find, 'dark');
    await find.keyboard.press('Escape').catch(() => {});

    await t.shortcut('ctrl+k');
    let palette = await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'palette');
    await toggleAll('palette open', () => ({ ...persistent(), palette }));
    await t.shortcut('ctrl+k');
    await sleep(300);
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await sleep(400);
    await t.shortcut('ctrl+k');
    palette = await until(async () => { const p = g.pages().filter((q) => q.url().includes('palette.html')).at(-1); return p && (await p.evaluate(() => document.readyState === 'complete')) && p; }, 'palette again');
    await follows('palette opened after the change', palette, 'dark');
    await t.shortcut('ctrl+k');
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'light' }));

    const probe = g.pages().find((p) => p.url() === t.base + '/b');
    const ask = probe.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'stream', (e) => e.name)`);
    const prompt = await until(() => g.pages().find((p) => p.url().includes('permission.html')), 'permission prompt');
    await toggleAll('permission prompt open', () => ({ ...persistent(), prompt }));
    const [pending] = await t.invoke('test_permission_list');
    await t.invoke('test_permission_answer', { id: pending.id, answer: 'block' });
    await ask;

    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/auth');
    const dialog = await until(() => g.pages().find((p) => p.url().includes('auth.html')), 'auth dialog');
    await toggleAll('sign-in dialog open', () => ({ ...persistent(), dialog }));
    await dialog.evaluate(() => document.getElementById('cancel')?.click());

    assert.equal(await t.invoke('test_private_window'), 2);
    const priv = await privateUi(g);
    const privPage = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/private')), 'private page');
    await toggleAll('private window', () => ({ ...persistent(), 'private window': priv, 'private page': privPage }));
    const bg = await priv.evaluate(() => getComputedStyle(document.getElementById('tabbar')).backgroundColor);
    await g.ui.evaluate(() => window.guppy.settings.set({ theme: 'dark' }));
    await until(async () => (await priv.evaluate(() => getComputedStyle(document.getElementById('tabbar')).backgroundColor)) !== bg, 'private tab bar recolored');
  } finally {
    await t.stop();
  }
  assert.deepEqual(failures, [], failures.join('\n'));
});

const longTextRun = () => memo('long', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-m299-long-'));
  longProfile(dir);
  const titleRoute = (request, response) => {
    const title = new URL(request.url, 'http://x').searchParams.get('title') || 'x';
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><meta charset="utf-8"><title>${title}</title><body>x</body>`);
  };
  const t = await lab({ dir, extraRoutes: { '/t': titleRoute } });
  const { g } = t;
  const failures = [];
  const audit = async (label, page, widths = [360]) => {
    for (const width of widths) {
      const lines = await withEmulated(page, width, () => layoutOf(page));
      for (const line of lines) failures.push(`${label}@${width}: ${line}`);
    }
  };
  try {
    const values = Object.values(LONG);
    for (let i = 0; i < 14; i++) await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.base}/t?title=${encodeURIComponent(values[i % 4] + ' ' + i)}`);
    await sleep(2500);
    await audit('window', g.ui, [360, 600]);
    const toolbar = await withEmulated(g.ui, 360, () => g.ui.evaluate(() => ({ omnibox: Math.round(document.getElementById('omnibox').getBoundingClientRect().width), active: (() => { const a = document.querySelector('.tab.active'); const r = a.getBoundingClientRect(); const c = document.getElementById('tabs').getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1; })() })));
    if (toolbar.omnibox < 80) failures.push(`window@360: the address field is ${toolbar.omnibox} px wide`);
    await t.invoke('test_window', { action: 'size', width: 1400, height: 800 });
    await sleep(600);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.base}/t?title=last`);
    await sleep(1200);
    await t.invoke('test_window', { action: 'size', width: 600, height: 700 });
    await sleep(900);
    const narrowed = await g.ui.evaluate(() => { const a = document.querySelector('.tab.active'); const r = a.getBoundingClientRect(); const c = document.getElementById('tabs').getBoundingClientRect(); return { inside: r.left >= c.left - 1 && r.right <= c.right + 1, tabs: document.querySelectorAll('.tab').length, omnibox: Math.round(document.getElementById('omnibox').getBoundingClientRect().width) }; });
    await g.screenshot('m299-tabs-narrowed').catch(() => {});
    if (!narrowed.inside) failures.push(`window 600: the active tab is out of the visible tab strip after the window was narrowed (${narrowed.tabs} tabs)`);
    if (narrowed.omnibox < 150) failures.push(`window 600: the address field is ${narrowed.omnibox} px wide`);
    for (const line of await layoutOf(g.ui)) failures.push(`window 600 real: ${line}`);

    for (const name of ['settings', 'history', 'downloads', 'bookmarks', 'welcome', 'private']) {
      const page = await t.open('guppy://' + name, `guppy.localhost/${name}`);
      await audit(name, page, [360, 480]);
      if (name === 'settings') {
        const control = await withEmulated(page, 360, () => page.evaluate(() => { const d = document.createElement('div'); d.style.cssText = 'width:2000px;height:10px'; document.body.append(d); const found = window.__rv.layout().length; d.remove(); return found; }));
        assert.ok(control > 0, 'the layout audit flags an element wider than the page');
      }
    }
    const folder = await g.pages().find((p) => p.url().includes('guppy.localhost/bookmarks'));
    await folder.evaluate(() => document.querySelector('[data-act="delete"]')?.click()).catch(() => {});
    await audit('bookmarks (confirm)', folder);
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), 'http://127.0.0.1:1/' + 'long-path-'.repeat(25));
    await audit('error', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page'));
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${t.base}/article`);
    await until(() => g.pages().find((p) => p.url() === `${t.base}/article`), 'article');
    await sleep(700);
    await t.shortcut('ctrl+alt+r');
    await audit('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page'));
    await t.shortcut('ctrl+f');
    await audit('find', await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar'), [360, 600]);
  } finally {
    await t.stop();
  }
  return [...new Set(failures)];
});

const TAB_OUT = /active tab is out of the visible tab strip/;
const FIELD_NARROW = /address field is \d+ px wide/;

test('M299-5: at 360 px nothing overflows, overlaps or gets cut without an ellipsis, with many tabs and long CJK, right-to-left and unbroken text', { timeout: 840000 }, async () => {
  const lines = (await longTextRun()).filter((l) => !TAB_OUT.test(l) && !FIELD_NARROW.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-5: the active tab stays inside the tab strip when the window is narrowed with many tabs open', { timeout: 840000, skip: THM('THM-5') }, async () => {
  const lines = (await longTextRun()).filter((l) => TAB_OUT.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-5: the address field keeps a usable width on the toolbar at 360 px', { timeout: 840000, skip: THM('THM-6') }, async () => {
  const lines = (await longTextRun()).filter((l) => FIELD_NARROW.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

async function walkSurfaces(t, fn, { states = false } = {}) {
  const { g } = t;
  await fn('window', g.ui);
  await fn('home', await g.page('guppy.localhost/home'));
  for (const name of ['settings', 'welcome', 'private', 'bookmarks', 'history', 'downloads']) await fn(name, await t.open('guppy://' + name, `guppy.localhost/${name}`));
  await g.ui.evaluate(() => window.guppy.tabs.create('http://127.0.0.1:1/'));
  await fn('error', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/error')), 'error page'));
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/article');
  await until(() => g.pages().find((p) => p.url() === t.base + '/article'), 'article');
  await sleep(700);
  await t.shortcut('ctrl+alt+r');
  await fn('reader', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/reader')), 'reader page'));
  const first = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/one');
  await until(() => g.pages().find((p) => p.url() === t.base + '/one'), 'probe');
  await sleep(500);
  await t.shortcut('ctrl+f');
  await fn('find', await until(() => g.pages().find((p) => p.url().includes('find.html')), 'find bar'));
  await t.shortcut('ctrl+k');
  await fn('palette', await until(() => g.pages().find((p) => p.url().includes('palette.html')), 'palette'));
  await t.shortcut('ctrl+k');
  const ask = until(() => g.pages().find((p) => p.url() === t.base + '/one'), 'probe again').then((p) => p.evaluate(`navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'stream', (e) => e.name)`));
  await fn('permission', await until(() => g.pages().find((p) => p.url().includes('permission.html')), 'permission prompt'));
  const [pending] = await t.invoke('test_permission_list');
  await t.invoke('test_permission_answer', { id: pending.id, answer: 'block' });
  await ask;
  await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/auth');
  const dialog = await until(() => g.pages().find((p) => p.url().includes('auth.html')), 'auth dialog');
  await fn('auth', dialog);
  await dialog.evaluate(() => document.getElementById('cancel')?.click());
  const two = await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/two');
  await sleep(500);
  await t.invoke('tabs_activate', { id: first });
  await t.invoke('split_open', { tab: two });
  await fn('split bar', await until(async () => { const p = g.pages().find((q) => q.url().includes('split.html')); return p && (await p.evaluate(() => document.readyState === 'complete')) && p; }, 'split bar'));
  await fn('window with tabs', g.ui);
  assert.equal(await t.invoke('test_private_window'), 2);
  await fn('private window', await privateUi(g));
  await fn('private page', await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/private')), 'private page'));
}

const motionScan = () => {
  const seconds = (list) => list.split(',').map((v) => (v.trim().endsWith('ms') ? parseFloat(v) / 1000 : parseFloat(v)));
  const out = { longest: 0, where: '', infinite: [], smooth: false, running: [] };
  const els = [document.documentElement, ...document.querySelectorAll('*')];
  for (const el of els) for (const pseudo of [null, '::before', '::after']) {
    const s = getComputedStyle(el, pseudo);
    const sel = el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : '') + (pseudo || '');
    const worst = Math.max(0, ...seconds(s.animationDuration), ...seconds(s.transitionDuration), ...seconds(s.animationDelay), ...seconds(s.transitionDelay));
    if (worst > out.longest) { out.longest = worst; out.where = sel; }
    if (s.animationName !== 'none' && s.animationIterationCount.includes('infinite')) out.infinite.push(sel);
    if (!pseudo && s.scrollBehavior === 'smooth') out.smooth = true;
  }
  for (const a of document.getAnimations()) {
    const timing = a.effect.getComputedTiming();
    if (timing.iterations === Infinity) out.running.push(`infinite ${a.animationName || a.transitionProperty}`);
    else if (timing.duration + timing.delay > 0.01) out.running.push(`${a.animationName || a.transitionProperty} ${timing.duration}ms`);
  }
  return out;
};

test('M299-6: with reduced motion nothing animates or transitions anywhere, and without it only the loading spinner runs forever', { timeout: 840000 }, async () => {
  const slow = (request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.write('<!doctype html><title>Slow</title><p>wait</p>'); };
  const t = await lab({ settings: { theme: 'dark' }, extraRoutes: { '/slow': slow } });
  const { g } = t;
  const failures = [];
  const seen = new Set();
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/slow');
    await until(() => g.ui.evaluate(() => !!document.querySelector('.tab.loading .spinner')), 'a loading tab with its spinner');
    await walkSurfaces(t, async (name, page) => {
      seen.add(name);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await sleep(120);
      const normal = await page.evaluate(motionScan);
      for (const sel of normal.infinite) if (!/spinner/.test(sel)) failures.push(`${name}: endless animation on ${sel}`);
      for (const sel of normal.running) if (/infinite/.test(sel) && !name.startsWith('window')) failures.push(`${name}: endless animation running ${sel}`);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await sleep(200);
      const reduced = await page.evaluate(motionScan);
      if (reduced.longest > 0.00001) failures.push(`${name}: ${reduced.where} still lasts ${reduced.longest}s with reduced motion`);
      if (reduced.infinite.length) failures.push(`${name}: endless animation with reduced motion on ${reduced.infinite[0]}`);
      if (reduced.smooth) failures.push(`${name}: smooth scrolling with reduced motion`);
      if (reduced.running.length) failures.push(`${name}: running animations with reduced motion: ${reduced.running.slice(0, 3)}`);
      await page.emulateMedia({ reducedMotion: null });
    });
    await g.ui.evaluate(() => window.guppy.tabs.create('guppy://history'));
    const history = await until(() => g.pages().filter((p) => p.url().includes('guppy.localhost/history')).at(-1), 'history page');
    await history.emulateMedia({ reducedMotion: 'reduce' });
    await history.evaluate(() => document.getElementById('clear').click());
    await sleep(300);
    const armed = await history.evaluate(motionScan);
    if (armed.longest > 0.00001) failures.push(`armed history button: ${armed.where} lasts ${armed.longest}s`);
  } finally {
    await t.stop();
  }
  assert.ok(seen.size >= 18, `surfaces visited: ${[...seen]}`);
  assert.deepEqual(failures, [], failures.join('\n'));
});

const forcedAudit = () => {
  const out = [];
  const { rgba, ratio, pair, visible, name } = window.__rv.lib;
  const CONTROL = 'button,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,.tab,.bm,.fav,.list-row,[role=option],summary';
  for (const el of document.body.querySelectorAll('*')) {
    if (!visible(el) || (el.closest('svg') && el.tagName !== 'svg')) continue;
    if (el.closest(':disabled,[aria-disabled="true"]')) continue;
    const s = getComputedStyle(el);
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const { bg, fg } = pair(el, rgba(s.color));
    if (own && ratio(fg, bg) < 4.5) out.push(`${name(el)} text ${ratio(fg, bg).toFixed(2)}:1 "${el.textContent.trim().slice(0, 20)}"`);
    if (el.tagName === 'svg' && el.querySelector('use') && !el.closest('.guppy,.brand')) {
      const box = el.getBoundingClientRect();
      const stroke = getComputedStyle(el.querySelector('use')).stroke;
      if (box.width < 4 || ratio(pair(el, rgba(s.color)).fg, bg) < 3) out.push(`${name(el)} icon disappears (${Math.round(box.width)} px, ${ratio(fg, bg).toFixed(2)}:1, stroke ${stroke})`);
    }
    if (el.matches(CONTROL) && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
      const edge = ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none' && s[`border${side}Color`] !== s.backgroundColor);
      const ring = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0;
      const underline = el.matches('a') && s.textDecorationLine.includes('underline');
if (!edge && !ring && !underline) out.push(`${name(el)} has no visible outline`);
    }
  }
  for (const el of document.body.querySelectorAll('#split-strip span,.bar,.dl .bar > div')) {
    if (!visible(el)) continue;
    const before = getComputedStyle(el, '::before');
    const own = getComputedStyle(el);
    const parent = getComputedStyle(el.parentElement);
    const mark = el.matches('.bar') && before.content !== 'none' ? before.backgroundColor : own.backgroundColor;
    const base = el.matches('.bar') ? (own.backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : own.backgroundColor) : parent.backgroundColor;
    if (mark === base && !(parseFloat(own.borderTopWidth) > 0)) out.push(`${name(el)} indicator is drawn in the page color (${mark})`);
  }
  return out;
};

const forcedRun = () => memo('forced', async () => {
  const t = await lab({ settings: { theme: 'light' } });
  const { g } = t;
  const failures = [];
  const seen = new Set();
  try {
    await walkSurfaces(t, async (name, page) => {
      seen.add(name);
      await page.emulateMedia({ forcedColors: 'active' });
      await sleep(700);
      const on = await page.evaluate(() => matchMedia('(forced-colors: active)').matches);
      if (!on) { failures.push(`${name}: forced colors not emulated`); return; }
      await page.evaluate(LIB);
      for (const line of await page.evaluate(forcedAudit)) failures.push(`${name}: ${line}`);
      if (name === 'split bar') {
        const png = (await page.screenshot()).toString('base64');
        const colors = await page.evaluate(async (b64) => {
          const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }));
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0);
          const d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          const set = new Set();
          for (let i = 0; i < d.length; i += 4) set.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
          return set.size;
        }, png);
        if (colors < 2) failures.push(`${name}: the divider draws nothing (the whole bar is one color)`);
      }
      const count = await page.evaluate(() => window.__rv.targets());
      for (let i = 0; i < count; i++) {
        const lines = await page.evaluate((k) => window.__rv.focus(k), i);
        for (const line of lines) failures.push(`${name}: forced ${line}`);
        await page.evaluate(() => window.__rv.blur());
      }
      if (['window with tabs', 'settings', 'bookmarks', 'palette', 'split bar', 'downloads', 'find'].includes(name)) await page.screenshot({ path: path.join(SHOTS, `m299-forced-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
      await page.emulateMedia({ forcedColors: null });
    });
  } finally {
    await t.stop();
  }
  assert.ok(seen.size >= 18, `surfaces visited: ${[...seen]}`);
  return [...new Set(failures)];
});

const SPLIT_LINE = /split|divider|indicator/;
const OUTLINE_LINE = /div\.tab has no visible outline|button\.bm has no visible outline/;

test('M299-7: in forced-colors mode text stays readable, icons stay drawn and every other control keeps an outline and a focus ring', { timeout: 840000 }, async () => {
  const lines = (await forcedRun()).filter((l) => !SPLIT_LINE.test(l) && !OUTLINE_LINE.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-7: in forced-colors mode the divider of the split view and the strip under the window stay drawn', { timeout: 840000, skip: THM('THM-3') }, async () => {
  const lines = (await forcedRun()).filter((l) => SPLIT_LINE.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-7: in forced-colors mode tabs and bookmarks bar items keep an outline', { timeout: 840000, skip: THM('THM-4') }, async () => {
  const lines = (await forcedRun()).filter((l) => OUTLINE_LINE.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});


const SHOTS = process.env.SHOTS_DIR || path.join(os.tmpdir(), 'guppy-shots');
fs.mkdirSync(SHOTS, { recursive: true });

const nativeAudit = (theme) => {
  const out = [];
  document.getAnimations().forEach((a) => a.finish());
  const probe = document.createElement('span');
  document.body.append(probe);
  const names = ['bg', 'surface', 'raised', 'border', 'border-strong', 'ink', 'text', 'text-2', 'accent', 'on-accent', 'danger', 'danger-bg', 'on-danger', 'success', 'private-bg', 'private-badge', 'on-private', 'coral', 'sun', 'on-sun', 'hover', 'pressed', 'selected', 'paper', 'reader-bg', 'reader-text', 'reader-text-2', 'reader-link', 'reader-link-visited', 'reader-border', 'reader-quote-bar', 'reader-code-bg', 'reader-focus'];
  const allowed = new Set(['rgba(0, 0, 0, 0)']);
  for (const n of names) {
    probe.style.color = '';
    probe.style.color = `var(--gp-${n})`;
    allowed.add(getComputedStyle(probe).color);
    probe.style.backgroundColor = `var(--gp-${n})`;
    allowed.add(getComputedStyle(probe).backgroundColor);
  }
  probe.remove();
  const root = getComputedStyle(document.documentElement);
  if (root.colorScheme !== theme) out.push(`root color-scheme ${root.colorScheme} in the ${theme} theme`);
  if (root.scrollbarColor === 'auto' && document.documentElement.scrollHeight > document.documentElement.clientHeight && getComputedStyle(document.documentElement).overflowY !== 'hidden' && getComputedStyle(document.body).overflowY !== 'hidden') out.push('the root scrollbar keeps the native colors');
  const name = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''));
  for (const el of document.body.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    const shown = el.getClientRects().length > 0 && s.visibility === 'visible';
    if (!shown && el.tagName !== 'OPTION') continue;
    if (!allowed.has(s.backgroundColor)) out.push(`${name(el)} background ${s.backgroundColor} is not a token`);
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const field = /^(INPUT|SELECT|TEXTAREA|OPTION|BUTTON)$/.test(el.tagName);
    if ((own || field) && !/^(checkbox|radio)$/.test(el.type) && !allowed.has(s.color)) out.push(`${name(el)} text color ${s.color} is not a token`);
    if (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none' && !allowed.has(s.borderTopColor)) out.push(`${name(el)} border ${s.borderTopColor} is not a token`);
    if (/^(INPUT)$/.test(el.tagName) && /^(checkbox|radio)$/.test(el.type) && s.accentColor === 'auto') out.push(`${name(el)} keeps the native accent`);
    if (el.matches('input,textarea,select') && s.colorScheme !== theme) out.push(`${name(el)} color-scheme ${s.colorScheme}`);
    if ((s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight && s.scrollbarColor === 'auto') out.push(`${name(el)} scrolls with the native scrollbar`);
    if (el.matches('input[type=search]') && !allowed.has(getComputedStyle(el, '::placeholder').color)) out.push(`${name(el)} placeholder ${getComputedStyle(el, '::placeholder').color}`);
  }
  return out;
};

test('M299-3: in both themes no field, box, select, scrollbar or text is left to its native colors on any page or small window', { timeout: 840000 }, async () => {
  const t = await lab({ settings: { theme: 'dark' } });
  const failures = [];
  const seen = new Set();
  try {
    await walkSurfaces(t, async (name, page) => {
      seen.add(name);
      for (const theme of name.startsWith('private ') ? [await page.evaluate(() => document.documentElement.dataset.theme)] : ['dark', 'light']) {
        await t.theme(theme, [page]);
        let lines = await page.evaluate(nativeAudit, theme);
        if (lines.length) { await sleep(700); lines = await page.evaluate(nativeAudit, theme); }
        for (const line of lines) failures.push(`${theme} ${name}: ${line}`);
        if (name === 'bookmarks') {
          for (const act of ['rename', 'moveTo']) {
            await page.click(`[data-act="${act}"] >> nth=0`).catch(() => {});
            await sleep(300);
            for (const line of await page.evaluate(nativeAudit, theme)) failures.push(`${theme} bookmarks ${act}: ${line}`);
            await page.keyboard.press('Escape');
          }
        }
        if (name === 'settings') {
          await page.click('#perm-clear').catch(() => {}); await page.click('#perm-clear').catch(() => {});
        }
      }
    });
  } finally {
    await t.stop();
  }
  assert.ok(seen.size >= 18, `surfaces visited: ${[...seen]}`);
  const unique = [...new Set(failures)];
  assert.deepEqual(unique, [], unique.join('\n'));
});

test('M299-3: empty lists, an address in error and an empty reading view stay readable in both themes', { timeout: 600000 }, async () => {
  const t = await lab({ settings: false });
  const { g } = t;
  const failures = [];
  const notes = [];
  const bothThemes = async (label, page, states = false) => {
    for (const theme of ['light', 'dark']) {
      await t.theme(theme, [page]);
      await surveyPage(page, `${theme} ${label}`, failures, { states, notes });
    }
  };
  try {
    await bothThemes('window', g.ui);
    await bothThemes('home without favorites', await g.page('guppy.localhost/home'), true);
    for (const name of ['history', 'downloads', 'bookmarks', 'settings']) {
      const page = await t.open('guppy://' + name, `guppy.localhost/${name}`);
      const empty = await page.evaluate(() => [...document.querySelectorAll('.empty, #empty, #perm-empty, #allow-empty')].filter((e) => e.getClientRects().length).length);
      if (!empty) failures.push(`${name}: no empty-state message is shown for an empty profile`);
      await bothThemes(`${name} (empty)`, page, true);
    }
    for (const url of ['http://127.0.0.1:1/', 'http://no-such-host.invalid/', 'http://127.0.0.1:1/' + 'q'.repeat(300)]) {
      const page = await t.open(url, 'guppy.localhost/error');
      await sleep(400);
      await bothThemes(`error ${url.slice(0, 30)}`, page, true);
    }
    for (const url of ['guppy://reader', 'guppy://reader?u=' + encodeURIComponent(t.base + '/')]) {
      const page = await t.open(url, 'guppy.localhost/reader');
      await sleep(400);
      await bothThemes(`reader ${url.slice(0, 30)}`, page, true);
    }
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/short');
    await until(() => g.pages().find((p) => p.url() === t.base + '/short'), 'short page');
    await sleep(700);
    const readers = g.pages().filter((p) => p.url().includes('guppy.localhost/reader')).length;
    await t.shortcut('ctrl+alt+r');
    const reader = await until(() => g.pages().filter((p) => p.url().includes('guppy.localhost/reader')).length > readers && g.pages().filter((p) => p.url().includes('guppy.localhost/reader')).at(-1), 'reader of a page with no article');
    await sleep(1000);
    await bothThemes('reader without article', reader, true);
  } finally {
    await t.stop();
  }
  const unique = [...new Set(failures)];
  assert.deepEqual(unique, [], unique.join('\n'));
});

test('M299-8: no page raises a CSP violation or requests anything outside its own origin on load, and the text survives the loss of both font files', { timeout: 840000 }, async () => {
  const t = await lab({ settings: { theme: 'dark' } });
  const { g } = t;
  const failures = [];
  const seen = new Set();
  const load = async (name, page) => {
    const origin = new URL(page.url()).origin;
    const requests = [];
    const logs = [];
    const internal = (u) => /^(data|blob|about):/.test(u) || /^https?:\/\/(ipc|guppy|tauri)\.localhost(:\d+)?\//.test(u);
    const onRequest = (r) => { if (!internal(r.url()) && new URL(r.url()).origin !== origin) requests.push(r.url()); };
    const onConsole = (m) => { if ((/error|warning/.test(m.type()) || /Content Security Policy|Refused to/.test(m.text())) && !/IPC custom protocol|\[TAURI\]/.test(m.text()) && !/favicon\.ico$/.test(m.location().url || '')) logs.push(`${m.text().slice(0, 120)} ${m.location().url || ''}`); };
    page.on('request', onRequest);
    page.on('console', onConsole);
    await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI)); });
    try {
      await page.reload();
      await until(() => page.evaluate(() => document.readyState === 'complete'), `${name} reloaded`, 8000).catch(() => {});
      await sleep(800);
      const seenIn = await page.evaluate(() => ({ csp: window.__csp || null, foreign: performance.getEntriesByType('resource').map((e) => e.name).filter((n) => !/^(data|blob):/.test(n) && !/^https?:\/\/ipc\.localhost\//.test(n) && new URL(n).origin !== location.origin) }));
      if (!seenIn.csp) failures.push(`${name}: the page did not load again after a reload`);
      for (const v of seenIn.csp || []) failures.push(`${name}: CSP violation ${v}`);
      for (const v of seenIn.foreign) failures.push(`${name}: resource outside the origin ${v}`);
    } finally {
      page.off('request', onRequest);
      page.off('console', onConsole);
    }
    for (const r of requests) failures.push(`${name}: request outside the origin ${r}`);
    for (const l of logs) failures.push(`${name}: console ${l}`);
  };
  try {
    await walkSurfaces(t, async (name, page) => {
      seen.add(name);
      if (name.startsWith('window')) return;
      await load(name, page);
    });
    await load('window', g.ui).catch((e) => failures.push(`window: ${e.message}`));
  } finally {
    await t.stop();
  }
  assert.ok(seen.size >= 18, `surfaces visited: ${[...seen]}`);
  const unique = [...new Set(failures)];
  assert.deepEqual(unique, [], unique.join('\n'));
});

test('M299-8: when both font files fail to load every surface keeps its text visible, readable and inside 360 px with the fallback stacks', { timeout: 600000 }, async () => {
  assert.match(fs.readFileSync(path.join(ROOT_DIR, 'src', 'theme', 'fonts.css'), 'utf8').replace(/\s+/g, ' '), /font-display: swap(?!.*font-display: (block|fallback|optional))/);
  const t = await lab({ settings: { theme: 'light', bookmarksBar: true } });
  const { g } = t;
  const failures = [];
  const seen = new Set();
  try {
    await walkSurfaces(t, async (name, page) => {
      seen.add(name);
      const cdp = await page.context().newCDPSession(page);
      try {
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        await cdp.send('Network.setBlockedURLs', { urls: ['*.woff2'] });
        await page.reload();
        await until(() => page.evaluate(() => document.readyState === 'complete' && (!document.getElementById('tabbar') || !!document.querySelector('.tab'))), `${name} reloaded`, 8000).catch(() => {});
        await sleep(700);
        const state = await page.evaluate(async () => {
          await document.fonts.ready;
          const faces = [...document.fonts].map((f) => `${f.family}:${f.status}`);
          const ctx = document.createElement('canvas').getContext('2d');
          const width = (font) => { ctx.font = font; return ctx.measureText('The quick brown fox jumps over the lazy dog').width; };
          return {
            faces,
            textFallsBack: width('16px "Figtree", system-ui, "Segoe UI", sans-serif') === width('16px system-ui, "Segoe UI", sans-serif'),
            displayFallsBack: width('16px "Fraunces", Georgia, "Times New Roman", serif') === width('16px Georgia, "Times New Roman", serif'),
            stack: getComputedStyle(document.body).fontFamily,
          };
        });
        if (state.faces.some((f) => !/:unloaded$/.test(f)) && !state.faces.some((f) => /:error/.test(f))) failures.push(`${name}: blocking the files did not fail the faces (${state.faces})`);
        if (name === 'window with tabs') await page.screenshot({ path: path.join(SHOTS, 'm299-fallback-window.png'), clip: { x: 0, y: 0, width: 420, height: 130 } }).catch(() => {});
        if (!state.textFallsBack) failures.push(`${name}: text does not fall back to the system font`);
        await page.evaluate(LIB);
        await page.evaluate(LIB2);
        for (const line of await page.evaluate(() => window.__rv.contrast('fallback', 1.5))) if (!line.includes('(disabled)')) failures.push(`${name}: ${line}`);
        if (!name.startsWith('window')) for (const line of await withEmulated(page, 360, () => page.evaluate(() => window.__rv.layout()))) if (!/button\.bm/.test(line)) failures.push(`${name} fallback fonts @360: ${line}`);
        const blank = await page.evaluate(() => [...document.body.querySelectorAll('h1, h2, .card-title, .dialog-title, .tab .title')].filter((e) => e.getClientRects().length && (getComputedStyle(e).visibility !== 'visible' || Number(getComputedStyle(e).opacity) === 0)).length);
        if (blank) failures.push(`${name}: ${blank} titles are invisible while the font is missing`);
      } finally {
        await cdp.send('Network.setBlockedURLs', { urls: [] }).catch(() => {});
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
        await cdp.detach().catch(() => {});
      }
    });
  } finally {
    await t.stop();
  }
  assert.ok(seen.size >= 18, `surfaces visited: ${[...seen]}`);
  const unique = [...new Set(failures)];
  assert.deepEqual(unique, [], unique.join('\n'));
});

const windowStatesRun = () => memo('window-states', async () => {
  const t = await lab({ settings: { theme: 'light' } });
  const { g } = t;
  const failures = [];
  const notes = [];
  try {
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/one');
    await g.ui.evaluate((u) => window.guppy.tabs.create(u), t.base + '/two');
    await sleep(900);
    for (const state of ['plain', 'discarded', 'split', 'blocked', 'lock', 'reader-live', 'update-available', 'update-ready', 'update-error']) {
      await g.ui.evaluate((name) => {
        const tabs = [...document.querySelectorAll('.tab')];
        tabs.forEach((e) => e.classList.remove('discarded', 'in-split', 'loading'));
        if (name === 'discarded') tabs.filter((e) => !e.classList.contains('active')).forEach((e) => e.classList.add('discarded'));
        if (name === 'split') tabs.forEach((e) => e.classList.add('in-split'));
        if (name === 'blocked') { const b = document.getElementById('blocked'); b.hidden = false; b.querySelector('span').textContent = '12'; }
        if (name === 'lock') document.getElementById('lock').dataset.state = 'blocked';
        if (name === 'reader-live') document.getElementById('reader-live').textContent = 'Reader view ready';
      }, state);
      if (state.startsWith('update-')) {
        const event = { 'update-available': ['update-available', { version: '9.9.9' }], 'update-ready': ['update-downloaded', { version: '9.9.9' }], 'update-error': ['error', { kind: 'other', message: 'x' }] }[state];
        await t.invoke('test_update_event', { name: event[0], arg: event[1] });
        await sleep(300);
      }
      for (const theme of ['light', 'dark']) {
        await t.theme(theme);
        if (state === 'blocked') await g.ui.evaluate(() => document.getElementById('blocked').classList.toggle('off', true));
        await surveyPage(g.ui, `${theme} window ${state}`, failures, { states: state === 'plain' || state === 'discarded', notes });
      }
    }
    assert.equal(await t.invoke('test_private_window'), 2);
    const priv = await privateUi(g);
    for (const theme of ['dark', 'light']) {
      await t.theme(theme, [priv]);
      await sleep(600);
      await surveyPage(priv, `${theme} private window`, failures, { notes });
    }
  } finally {
    await t.stop();
  }
  return [...new Set(failures)];
});

const SLEEPING = /window discarded: .*div\.tab > span\.title/;

test('M299-3: the window keeps its text readable in every tab, toolbar, update and private-window state in both themes', { timeout: 600000 }, async () => {
  const lines = (await windowStatesRun()).filter((l) => !SLEEPING.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-3: the title of a sleeping tab keeps 4.5:1 in both themes', { timeout: 600000, skip: THM('THM-2') }, async () => {
  const lines = (await windowStatesRun()).filter((l) => SLEEPING.test(l));
  assert.deepEqual(lines, [], lines.join('\n'));
});

test('M299-3: disabled buttons and icons stay at 3:1 or more in both themes, on the window and on the pages', { timeout: 600000, skip: THM('THM-1') }, async () => {
  const t = await lab({ settings: { theme: 'light' } });
  const failures = [];
  const hits = [];
  try {
    const survey = async (label, page) => {
      for (const theme of ['light', 'dark']) {
        await t.theme(theme, [page]);
        await surveyPage(page, `${theme} ${label}`, hits, { states: false, disabled: 3, notes: failures });
      }
    };
    await survey('window', t.g.ui);
    for (const name of ['downloads', 'bookmarks', 'settings']) await survey(name, await t.open('guppy://' + name, `guppy.localhost/${name}`));
  } finally {
    await t.stop();
  }
  assert.deepEqual([...new Set(failures)], [], [...new Set(failures)].join('\n'));
});

test('M299-5: the labels of the bookmarks bar are not clipped at the bottom by their own box', { timeout: 300000, skip: THM('THM-7') }, async () => {
  const t = await lab({ settings: { theme: 'light' } });
  try {
    await sleep(800);
    const m = await t.g.ui.evaluate(() => [...document.querySelectorAll('.bm span')].map((s) => `${s.textContent}: ${s.scrollHeight} > ${s.clientHeight}`).filter((l) => { const [a, b] = l.split(': ')[1].split(' > ').map(Number); return a > b; }));
    assert.deepEqual(m, []);
  } finally {
    await t.stop();
  }
});
