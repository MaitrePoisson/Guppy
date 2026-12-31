// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const http = require('http');
const assert = require('node:assert');
const { launchApp } = require('../helpers/launch');
const en = require('../../src/i18n/locales/en.json');
const fr = require('../../src/i18n/locales/fr.json');

const DICT = { en, fr };
const WHITELIST = ['Guppy', 'Zoom', 'Menu', 'DuckDuckGo', 'Google', 'Bing', 'Brave', 'Qwant', 'Ecosia', 'Startpage', 'English', 'Fran\u00e7ais'];


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 10000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(100); }
  throw new Error('timeout: ' + label);
}

const menuLabels = (entries) => entries.flatMap((e) => (e.type === 'item' ? [e.label] : e.type === 'submenu' ? [e.label, ...menuLabels(e.items)] : []));
const menuTexts = async (win, where) => menuLabels(await win.evaluate(() => window.__TAURI__.core.invoke('test_menu'))).map((text) => ({ where, text }));

function collect() {
  const out = [];
  const add = (s) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); if (s) out.push(s); };
  add(document.title);
  for (const line of document.body.innerText.split('\n')) add(line);
  for (const el of document.querySelectorAll('*')) for (const a of ['title', 'aria-label', 'placeholder', 'alt']) add(el.getAttribute(a));
  return out;
}

const pattern = (text) => new RegExp(`(?<!\\p{L})${text.replace(/\s+/g, ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+?')}(?!\\p{L})`, 'u');
const clean = (s) => WHITELIST.reduce((acc, w) => acc.split(w).join(' '), s);

const FIXTURE_FOLDERS = ['Bookmarks bar', 'Other bookmarks'];
const createdFolders = () => [fr['bookmarks.newFolderName'], en['bookmarks.newFolderName']];
const userData = (where, text) => {
  const names = where === 'after the live switch' ? [...createdFolders(), ...FIXTURE_FOLDERS] : /\((imported|invalid|export)|history/.test(where) ? FIXTURE_FOLDERS : [];
  return names.reduce((acc, name) => acc.split(name).join(' '), text);
};

function leaks(texts, lang) {
  const other = lang === 'fr' ? 'en' : 'fr';
  const forbidden = Object.keys(en).filter((k) => DICT[other][k] !== DICT[lang][k] && /\p{L}/u.test(DICT[other][k].replace(/\{\w+\}/g, ''))).map((k) => ({ k, re: pattern(DICT[other][k]) }));
  const found = [];
  for (const { where, text } of texts) {
    const c = clean(userData(where, text));
    for (const { k, re } of forbidden) if (re.test(c)) found.push(`${where}: "${text}" contains ${other}:${k}`);
  }
  return found;
}

const SHOWN = ['home.', 'error.', 'welcome.', 'settings.', 'history.', 'bookmarks.', 'update.'];
const UNSEEN_OK = ['settings.update.historyLoading', 'settings.update.historyError', 'settings.update.historyEmpty', 'settings.update.historyInstalled', 'settings.update.historyUntranslated', 'history.yesterday', 'bookmarks.error', 'bookmarks.fileFilter', 'update.confirm', 'home.units', 'home.memory.slept.one', 'home.memory.slept.other', 'home.notes.failed', 'home.notes.loadfailed', 'home.memory.failed', 'settings.data.done', 'settings.data.failed', 'settings.default.yes', 'settings.default.failed', 'settings.import.none'];

const fixture = (name) => path.join(__dirname, '..', 'fixtures', name);

async function visit(lang, base) {
  const dialogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-leak-dialog-'));
  const dialogFile = path.join(dialogDir, 'dialog.json');
  const answer = (open, save) => () => fs.writeFileSync(dialogFile, JSON.stringify({ open: open ?? null, save: save ?? null }));
  const g = await launchApp({ language: lang, env: { GUPPY_E2E_DIALOG_FILE: dialogFile, GUPPY_TEST_UPDATER: 'fake' } });
  const texts = [];
  try {
    const win = g.ui;
    const tabs = () => win.evaluate(() => window.guppy.tabs.list());
    const active = async () => (await tabs()).find((t) => t.active);
    await until(async () => (await tabs()).length === 1, 'first tab');
    await until(async () => { const tab = await active(); return tab && !tab.loading && tab.title === (lang === 'fr' ? 'Accueil' : 'Home'); }, 'first tab translated');
    const updateEvent = (n, a) => win.evaluate(([name, arg]) => window.__TAURI__.core.invoke('test_update_event', { name, arg }), [n, a]);
    const push = (where, list) => list.forEach((text) => texts.push({ where, text }));
    const inTab = async (prefix, code) => g.pages().filter((p) => p.url().includes(prefix)).at(-1).evaluate(code);
    const page = async (name, url, steps = []) => {
      await win.evaluate((u) => window.guppy.tabs.create(u), url);
      const prefix = url.replace('guppy://', 'guppy.localhost/').split('?')[0];
      await g.page(prefix);
      await until(() => inTab(prefix, "window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), `${url} translated`);
      await sleep(300);
      const read = async (state) => {
        push(`${name}${state}`, await inTab(prefix, collect));
        push(`window with ${name}${state}`, await win.evaluate(collect));
      };
      await read('');
      for (const [state, code, before] of steps) { before?.(); await inTab(prefix, `(() => { ${code} })()`); await sleep(300); await read(` (${state})`); }
      await win.evaluate((id) => window.guppy.tabs.close(id), (await active()).id);
    };

    push('window', await win.evaluate(collect));
    for (const [name, arg] of [['update-available', { version: '9.9.9' }], ['download-progress', { percent: 42 }], ...['offline', 'timeout', 'server', 'signature', 'interrupted', 'install', 'other'].flatMap((kind) => [['update-not-available'], ['error', { kind, message: 'network down' }]]), ['update-downloaded', { version: '9.9.9' }]]) {
      await win.evaluate(([n, a]) => window.__TAURI__.core.invoke('test_update_event', { name: n, arg: a }), [name, arg]);
      await sleep(300);
      push(`window (${name})`, await win.evaluate(collect));
    }
    await win.evaluate(() => window.__TAURI__.core.invoke('update_install'));
    await sleep(300);
    push('window (installing)', await win.evaluate(collect));
    texts.push(...await menuTexts(win, 'three-dot menu'));
    await page('home (empty)', 'guppy://home');
    await page('bookmarks (empty)', 'guppy://bookmarks');
    await page('history (empty)', 'guppy://history');
    const next = "document.getElementById('continue').click()";
    await page('welcome', 'guppy://welcome', [['engine', next], ['look', next], ['habits', next]]);
    await page('private', 'guppy://private');
    for (const d of ['ERR_NAME_NOT_RESOLVED', 'ERR_INTERNET_DISCONNECTED', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_TIMED_OUT', 'ERR_CERT_AUTHORITY_INVALID', 'ERR_FAILED', 'crashed']) {
      await page(`error ${d}`, `guppy://error?u=${encodeURIComponent(base + '/x')}&d=${d === 'crashed' ? d : 'net::' + d}`);
    }
    await page('settings', 'guppy://settings', [
      ['saved', "document.getElementById('restore').click()"],
      ['rejected', "const h = document.getElementById('homepage'); h.value = 'nope'; document.getElementById('home-form').requestSubmit()"],
      ['invalid', "document.getElementById('allow-host').value = 'http://x y'; document.getElementById('allow-form').requestSubmit()"],
      ['permissions', "window.guppyInternal.permissions.set('perm.test', 'camera', 'allow')"],
      ['update up to date', '0', () => updateEvent('update-not-available')],
      ['update checking', '0', () => updateEvent('checking-for-update')],
      ['update available', '0', () => updateEvent('update-available', { version: '9.9.9' })],
      ['update failed', '0', () => updateEvent('error', { kind: 'signature', message: 'bad' })],
      ['update off', "document.getElementById('autoUpdate').click()"],
    ]);

    await win.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, base + '/page']);
    await until(async () => { const t = await active(); return t.url === base + '/page' && t.title === 'Page' && !t.loading; }, 'visited page');
    await win.evaluate(() => window.guppy.bookmarks.toggle());
    await until(() => win.evaluate(() => window.guppy.bookmarks.list().then((l) => l.length === 1)), 'bookmark saved');
    push('window (bookmarked page)', await win.evaluate(collect));
    await page('home', 'guppy://home', [
      ['blocker panel', "document.getElementById('panel-blocker').showPopover()"],
      ['memory panel', "document.getElementById('panel-memory').showPopover()"],
      ['tabs asleep', "document.getElementById('sleep-all').click()"],
      ['no tab to sleep', "document.getElementById('sleep-all').click()"],
      ['note typed', "const n = document.getElementById('note'); n.value = 'x'; n.dispatchEvent(new Event('input'))"],
      ['note waiting', ''],
      ['note saved', ''],
      ['notes panel', "document.getElementById('panel-notes').showPopover()"],
      ['shortcuts edited', "document.getElementById('panel-notes').hidePopover(); document.getElementById('dock-edit').click()"],
      ['shortcut form', "document.querySelector('.fav-add').click()"],
      ['shortcut refused', "document.getElementById('add-url').value = 'nope'; document.getElementById('add-confirm').click()"],
      ['shortcut added', "document.getElementById('add-url').value = 'https://perm.test'; document.getElementById('add-confirm').click()"],
    ]);
    await page('bookmarks', 'guppy://bookmarks', [
      ['new folder', "document.getElementById('new-folder').click()"],
      ['folder created', "document.querySelector('.rename').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))"],
      ['move to', "document.querySelector('[data-act=moveTo]').click()"],
      ['moved', "const s = document.querySelector('.acts select'); s.value = s.options[1].value; s.dispatchEvent(new Event('change'))"],
      ['inside a folder', "document.querySelector('#folders [data-folder]:not([data-folder=\"\"]) .choose').click()"],
      ['subfolder', "document.getElementById('new-folder').click()"],
      ['subfolder created', "document.querySelector('.rename').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))"],
      ['collapsed', "document.querySelector('[data-act=toggle]:not(.blank)').click()"],
      ['confirmation', "document.querySelector('#folders [data-folder=\"\"] .choose').click(); document.querySelector('.tn button.open + .acts [data-act=delete]').click()"],
      ['no result', "const f = document.getElementById('filter'); f.value = 'zzz-none'; f.dispatchEvent(new Event('input'))"],
      ['imported', "document.getElementById('import').click()", answer(fixture('bookmarks-netscape.html'))],
      ['imported again', "document.getElementById('import').click()"],
      ['invalid file', "document.getElementById('import').click()", answer(fixture('bookmarks-invalid.html'))],
      ['exported', "document.getElementById('export').click()", answer(null, path.join(dialogDir, 'export.html'))],
      ['export failed', "document.getElementById('export').click()", answer(null, path.join(dialogDir, 'none', 'export.html'))],
    ]);
    await page('history', 'guppy://history', [
      ['no result', "const f = document.getElementById('filter'); f.value = 'zzzz-none'; f.dispatchEvent(new Event('input'))"],
      ['clear', "const f = document.getElementById('filter'); f.value = ''; f.dispatchEvent(new Event('input')); document.getElementById('clear').click()"],
    ]);

    const other = lang === 'fr' ? 'en' : 'fr';
    await win.evaluate((u) => window.guppy.tabs.create(u), 'guppy://settings');
    await until(async () => (await active())?.url === 'guppy://settings', 'settings tab');
    await until(() => inTab('guppy.localhost/settings', "window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'settings translated');
    await win.evaluate((l) => window.guppy.settings.set({ language: l }), other);
    await until(async () => (await win.evaluate(() => window.guppy.i18n.get())).lang === other, 'language switched');
    await sleep(500);
    const switched = [...await inTab('guppy.localhost/settings', collect), ...await win.evaluate(collect)].map((text) => ({ where: 'after the live switch', text }));
    switched.push(...await menuTexts(win, 'three-dot menu after the live switch'));
    return { texts, switched, other };
  } finally {
    await g.close();
  }
}

test('I18n: the leak detector sees a leak and tolerates the whitelist', () => {
  assert.strictEqual(leaks([{ where: 'x', text: 'Page: Retry' }], 'fr').length, 1);
  assert.ok(leaks([{ where: 'x', text: '3 of 7' }], 'fr').length >= 1);
  assert.strictEqual(leaks([{ where: 'x', text: 'R\u00e9essayer' }], 'en').length, 1);
  assert.deepStrictEqual(leaks([{ where: 'x', text: 'Guppy — Zoom' }, { where: 'x', text: 'Accueil' }], 'fr'), []);
});

test('I18n: no text of the other language leaks in the window and the guppy:// pages', { timeout: 600000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Page</title>page'); });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://localhost:${srv.address().port}`;
  try {
    for (const lang of ['fr', 'en']) {
      const { texts, switched, other } = await visit(lang, base);
      assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
      const all = texts.map((t) => t.text);
      const unseen = Object.keys(en).filter((k) => SHOWN.some((p) => k.startsWith(p)) && !UNSEEN_OK.includes(k) && !all.some((s) => pattern(DICT[lang][k]).test(s)));
      assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
      assert.deepStrictEqual(leaks(switched, other), [], `${lang} -> ${other}: leaks after the live switch`);
    }
  } finally {
    srv.close();
  }
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { startSlowServer } = require('../helpers/slow-server');

async function visitDownloads(lang) {
  const slow = await startSlowServer({ interval: 1000 });
  const gone = await startSlowServer({ interval: 1000 });
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-dll-'));
  const g = await launchRaw({ language: lang, env: { GUPPY_DOWNLOADS_DIR: folder } });
  const texts = [];
  try {
    const tabs = () => g.evaluate('window.guppy.tabs.list()').catch(() => []);
    await until(async () => (await tabs()).find((t) => t.active)?.url === 'guppy://home', 'home');
    assert.strictEqual(await g.invoke('test_shortcut', { chord: 'ctrl+j' }), true);
    await until(async () => (await tabs()).find((t) => t.active)?.url === 'guppy://downloads', 'Ctrl+J');
    const page = await g.page('guppy.localhost/downloads');
    const ready = () => page.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false);
    await until(ready, 'translated');
    const read = async (where) => {
      await sleep(300);
      for (const text of await page.evaluate(`(${collect})()`)) texts.push({ where, text });
      for (const text of await g.evaluate(`(${collect})()`)) texts.push({ where: `window with ${where}`, text });
    };
    const row = (name) => `[...document.querySelectorAll('li.dl')].find((li) => li.querySelector('.open > span').textContent === '${name}')`;
    const status = (name) => page.evaluate(`${row(name)}?.querySelector('.status').textContent ?? ''`);
    const isState = (key, text) => [en, fr].some((d) => text.startsWith(d[`downloads.state.${key}`]));
    await read('downloads (empty)');
    for (const url of [slow.url + '/fast.txt', gone.url + '/slow.bin', slow.url + '/other.bin']) await g.evaluate(`window.guppy.tabs.create(${JSON.stringify(url)})`);
    await g.evaluate("window.guppy.tabs.list().then((list) => window.guppy.tabs.activate(list.find((t) => t.url === 'guppy://downloads').id))");
    await until(async () => isState('completed', await status('fast.txt')) && /\d+%/.test(await status('slow.bin')) && /\d+%/.test(await status('other.bin')), 'downloads running');
    await until(async () => !/ · 0%$/.test(await status('slow.bin')), 'bytes received');
    await read('downloads (running)');
    await page.evaluate(`${row('other.bin')}.querySelector('[data-act=toggle]').click()`);
    await until(async () => isState('paused', await status('other.bin')), 'paused');
    await read('downloads (paused)');
    await page.evaluate(`${row('other.bin')}.querySelector('[data-act=cancel]').click()`);
    await until(async () => isState('cancelled', await status('other.bin')), 'cancelled');
    fs.rmSync(path.join(folder, 'fast.txt'));
    gone.close();
    await until(async () => isState('interrupted', await status('slow.bin')), 'failed state');
    await page.evaluate("window.dispatchEvent(new Event('focus'))");
    await until(async () => { const text = await status('fast.txt'); return [en, fr].some((d) => text.includes(d['downloads.missing'])); }, 'file missing');
    await read('downloads (cancelled, failed, file missing)');
    const other = lang === 'fr' ? 'en' : 'fr';
    await g.evaluate(`window.guppy.settings.set({ language: '${other}' })`);
    await until(async () => (await g.evaluate('window.guppy.i18n.get()')).lang === other, 'language switched');
    await sleep(500);
    const switched = [...await page.evaluate(`(${collect})()`), ...await g.evaluate(`(${collect})()`)].map((text) => ({ where: 'after the live switch', text }));
    return { texts, switched, other };
  } finally {
    await g.close();
    slow.close();
    gone.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
}

test('I18n: the downloads page shows no text of the other language, in every state and after a live language switch', { timeout: 300000 }, async () => {
  for (const lang of ['fr', 'en']) {
    const { texts, switched, other } = await visitDownloads(lang);
    assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
    const all = texts.map((t) => t.text);
    const unseen = Object.keys(en).filter((k) => /^(page.)?downloads./.test(k) && !all.some((s) => pattern(DICT[lang][k]).test(s)));
    assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
    assert.deepStrictEqual(leaks(switched, other), [], `${lang} -> ${other}: leaks after the live switch`);
  }
});

test('I18n: the find bar shows no text of the other language, with a result, no result, and after a live language switch', { timeout: 300000 }, async () => {
  const srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Page</title>guppy and guppy'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    for (const lang of ['fr', 'en']) {
      const g = await launchApp({ language: lang });
      try {
        const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
        const active = async () => (await tabs()).find((t) => t.active);
        await until(async () => (await active())?.url === 'guppy://home', 'home');
        await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, `http://127.0.0.1:${srv.address().port}/`]);
        await until(async () => { const t = await active(); return t.title === 'Page' && !t.loading; }, 'page');
        await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' }));
        const bar = await until(async () => g.pages().find((p) => p.url().includes('find.html')), 'find bar');
        await until(() => bar.evaluate("window.i18nReady.then(() => !document.documentElement.classList.contains('i18n-pending'))").catch(() => false), 'bar translated');
        const texts = [];
        const read = async (where) => { await sleep(300); for (const text of await bar.evaluate(collect)) texts.push({ where, text }); };
        await read('find bar');
        await bar.focus('#q');
        await bar.keyboard.type('guppy');
        await until(async () => (await bar.evaluate(() => document.getElementById('count').textContent)) !== '', 'result');
        await read('find bar with a result');
        await bar.focus('#q');
        await bar.keyboard.type('zzz');
        await until(async () => /^0/.test(await bar.evaluate(() => document.getElementById('count').textContent)), 'no result');
        await read('find bar without result');
        assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
        const all = texts.map((t) => t.text);
        const unseen = Object.keys(en).filter((k) => k.startsWith('find.') && !all.some((s) => pattern(DICT[lang][k]).test(s)));
        assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
        const other = lang === 'fr' ? 'en' : 'fr';
        await g.ui.evaluate((l) => window.guppy.settings.set({ language: l }), other);
        await until(async () => (await g.ui.evaluate(() => window.guppy.i18n.get())).lang === other, 'language switched');
        await sleep(500);
        const switched = (await bar.evaluate(collect)).map((text) => ({ where: 'find bar after the live switch', text }));
        assert.deepStrictEqual(leaks(switched, other), [], `${lang} -> ${other}: leaks after the live switch`);
      } finally {
        await g.close();
      }
    }
  } finally {
    srv.close();
  }
});

test('I18n: the page and tab context menus show no text of the other language, and every message of theirs is displayed', { timeout: 300000 }, async () => {
  const srv = http.createServer((q, res) => {
    if (q.url === '/i.png') { res.setHeader('content-type', 'image/png'); return res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')); }
    res.setHeader('content-type', 'text/html');
    res.end('<title>Page</title><body style="margin:0"><a id=l href="/x" style="position:absolute;left:20px;top:20px">link</a><img id=i src="/i.png" width=60 height=60 style="position:absolute;left:20px;top:80px"><input id=f value="abc" style="position:absolute;left:20px;top:160px">');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const wanted = Object.keys(en).filter((k) => /^ctx\./.test(k) || /^tabs\.(closeOthers|duplicate|moveToNewWindow|moveToWindow)$/.test(k) || /^edit\.(cut|copy|paste|selectAll)$/.test(k) || ['menu.closeTab', 'menu.reopen', 'toolbar.back', 'toolbar.forward', 'toolbar.reload'].includes(k));
  try {
    for (const lang of ['fr', 'en']) {
      const g = await launchApp({ language: lang });
      try {
        const invoke = (c) => g.ui.evaluate((name) => window.__TAURI__.core.invoke(name), c);
        const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
        const active = async () => (await tabs()).find((t) => t.active);
        await until(async () => { const t = await active(); return t?.url === 'guppy://home' && !t.loading; }, 'home');
        await g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await active()).id, `http://127.0.0.1:${srv.address().port}/`]);
        await until(async () => { const t = await active(); return t.title === 'Page' && !t.loading; }, 'page');
        await invoke('test_context_menu');
        const texts = [];
        const read = async (where, page, selector) => {
          await page.locator(selector).click({ button: 'right' });
          const menu = await until(async () => (await invoke('test_context_menu'))?.entries, `${where} menu`);
          menuLabels(menu).forEach((text) => texts.push({ where, text }));
        };
        const web = () => g.pages().filter((p) => p.url().startsWith('http://127.0.0.1')).at(-1);
        await read('link menu', web(), '#l');
        await web().evaluate(() => getSelection().selectAllChildren(document.getElementById('l')));
        await read('selection menu', web(), '#l');
        await web().evaluate(() => getSelection().removeAllRanges());
        await read('image menu', web(), '#i');
        await web().locator('#f').click();
        await web().evaluate(() => document.getElementById('f').select());
        await read('input menu', web(), '#f');
        await read('tab menu', g.ui, '.tab');
        assert.equal(await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+n', window: 1 })), true);
        await until(async () => (await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'))).webviews.some((w) => w.label === 'ui-2'), 'second window');
        await read('tab menu with two windows', g.ui, '.tab');
        assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
        const all = texts.map((t) => t.text);
        const unseen = wanted.filter((k) => !all.some((s) => pattern(DICT[lang][k]).test(s)));
        assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
      } finally {
        await g.close();
      }
    }
  } finally {
    srv.close();
  }
});

test('I18n: a second window shows no text of the previous language after a live switch from the first', { timeout: 300000 }, async () => {
  for (const [from, to] of [['en', 'fr'], ['fr', 'en']]) {
    const g = await launchApp({ language: from });
    try {
      const invoke = (page, command, args = {}) => page.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
      const ids = async () => {
        const found = {};
        for (const page of g.pages().filter((p) => p.url().includes('tauri.localhost'))) found[await invoke(page, 'window_id').catch(() => 0)] = page;
        return found;
      };
      const loaded = async (page) => { const t = (await page.evaluate(() => window.guppy.tabs.list())).find((x) => x.active); return t && t.title && !t.loading; };
      await until(() => loaded(g.ui), 'first window loaded');
      assert.strictEqual(await invoke(g.ui, 'test_shortcut', { chord: 'ctrl+n' }), true);
      const second = await until(async () => (await ids())[2], 'second window interface', 15000);
      await until(() => loaded(second), 'second window loaded');
      await invoke(g.ui, 'settings_set', { patch: { language: to } });
      await until(async () => (await second.evaluate(() => document.getElementById('reload').getAttribute('aria-label'))) === (to === 'fr' ? 'Actualiser' : 'Reload'), 'language reached the second window');
      await sleep(300);
      const texts = [];
      for (const [where, page] of [['first window', g.ui], ['second window', second]]) for (const text of await page.evaluate(collect)) texts.push({ where, text });
      for (const text of menuLabels(await invoke(second, 'test_menu'))) texts.push({ where: 'menu', text });
      assert.deepStrictEqual(leaks(texts, to), [], `${from} -> ${to}: leaks`);
    } finally {
      await g.close();
    }
  }
});

test('I18n: the permission prompt shows no text of the other language, for every kind, and every message of it is displayed', { timeout: 300000 }, async () => {
  const { twoHosts } = require('../helpers/two-hosts');
  const probes = {
    camera: 'navigator.mediaDevices.getUserMedia({ video: true }).then((s) => s.getTracks().forEach((t) => t.stop()), () => {})',
    microphone: 'navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => s.getTracks().forEach((t) => t.stop()), () => {})',
    geolocation: 'new Promise((r) => navigator.geolocation.getCurrentPosition(r, r, { timeout: 3000 }))',
    notifications: 'Notification.requestPermission()',
  };
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  try {
    for (const lang of ['fr', 'en']) {
      const g = await launchApp({ language: lang });
      try {
        await g.ui.evaluate((u) => window.guppy.tabs.create(u), `${hosts.resources}/`);
        const page = await g.page(`${hosts.resources}/`);
        await until(async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).every((t) => !t.loading), 'tab loaded');
        const texts = [];
        for (const kind of Object.keys(probes)) {
          page.evaluate(probes[kind]).catch(() => {});
          const dialog = await until(async () => {
            const found = g.pages().find((p) => p.url().includes('permission.html'));
            return found && (await found.evaluate(() => document.getElementById('question').textContent !== '').catch(() => false)) ? found : null;
          }, `${kind} prompt`);
          for (const text of await dialog.evaluate(collect)) texts.push({ where: `prompt ${kind}`, text });
          await dialog.keyboard.press('Escape').catch(() => {});
          await until(() => !g.pages().some((p) => p.url().includes('permission.html')), `${kind} prompt closed`);
        }
        assert.deepStrictEqual(leaks(texts, lang), [], `${lang}: leaks`);
        const all = texts.map((t) => t.text);
        const unseen = Object.keys(en).filter((k) => k.startsWith('permission.') && !all.some((s) => pattern(DICT[lang][k]).test(s)));
        assert.deepStrictEqual(unseen, [], `${lang}: messages never displayed: ${unseen.join(', ')}`);
      } finally {
        await g.close();
      }
    }
  } finally {
    hosts.close();
  }
});
