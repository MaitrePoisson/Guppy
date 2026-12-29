// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-welcome-'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000, detail = null) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label + (detail ? ' ' + JSON.stringify(await detail().catch((e) => String(e)))  : ''));
}

const open = async (dir) => {
  const g = await launchApp({ userDataDir: dir, language: null, locale: 'fr' });
  const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
  const settled = async () => {
    const list = await tabs();
    return list.length && list.every((t) => !t.loading && t.url) ? list : null;
  };
  return { g, tabs, settled, settings: () => g.ui.evaluate(() => window.guppy.settings.get()) };
};

const welcomeState = (page) => page.evaluate(() => ({
  lang: document.documentElement.lang,
  button: document.getElementById('continue').textContent,
  checked: document.querySelector('input:checked')?.value,
  focus: document.activeElement.value,
  names: [...document.querySelectorAll('#langs label')].map((l) => l.textContent),
  ready: !document.documentElement.classList.contains('i18n-pending'),
  hasFocus: document.hasFocus(),
}));

test('first launch shows the welcome page until a language is validated (4 launches, French system)', { timeout: 240000 }, async () => {
  const dir = tempDir();
  let a = await open(dir);
  try {
    const list = await until(a.settled, 'first tab');
    assert.deepEqual(list.map((t) => t.url), ['guppy://welcome']);
    assert.ok(list[0].active);
    await until(async () => (await a.tabs())[0].title === 'Bienvenue', 'translated title');
    assert.equal((await a.settings()).language, null);
    assert.equal((await a.g.ui.evaluate(() => window.guppy.i18n.get())).lang, 'fr');
    const page = await a.g.page('guppy.localhost/welcome');
    await until(async () => (await page.textContent('#continue')) === 'Continuer', 'welcome translated');
    await a.g.screenshot('m196-welcome-fr', page);
    await until(async () => ((await a.g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'))).title) === 'Bienvenue - Guppy', 'localized window title');
  } finally {
    await a.g.close();
  }

  a = await open(dir);
  try {
    const list = await until(a.settled, 'welcome again');
    assert.deepEqual(list.map((t) => t.url), ['guppy://welcome']);
    await a.g.ui.evaluate((id) => window.guppy.tabs.navigate(id, 'guppy://settings'), list[0].id);
    await until(async () => (await a.tabs())[0].url === 'guppy://settings', 'navigated away');
    assert.equal((await a.settings()).language, null);
  } finally {
    await a.g.close();
  }

  a = await open(dir);
  try {
    const list = await until(async () => {
      const x = await a.settled();
      return x?.length === 2 ? x : null;
    }, 'restored tab and welcome');
    assert.deepEqual(list.map((t) => t.url), ['guppy://settings', 'guppy://welcome']);
    assert.ok(list[1].active);
    const page = await a.g.page('guppy.localhost/welcome');
    await until(async () => (await welcomeState(page)).names.length, 'welcome rendered');
    await page.click('#skip');
    await until(async () => (await a.tabs())[1].url === 'guppy://home', 'welcome to home');
    assert.equal((await a.settings()).language, 'fr');
  } finally {
    await a.g.close();
  }

  a = await open(dir);
  try {
    const list = await until(a.settled, 'restored');
    assert.deepEqual(list.map((t) => t.url), ['guppy://settings']);
    assert.equal((await a.settings()).language, 'fr');
  } finally {
    await a.g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('welcome page: keyboard-only choice, instant preview, nothing stored before Continue (2 launches)', { timeout: 150000 }, async () => {
  const dir = tempDir();
  let a = await open(dir);
  try {
    const page = await a.g.page('guppy.localhost/welcome');
    const state = () => welcomeState(page);
    const s = await until(async () => {
      const x = await state().catch(() => null);
      return x?.names.length && x.ready ? x : null;
    }, 'welcome rendered');
    assert.deepEqual(s.names, ['English', 'Fran\u00e7ais']);
    assert.equal(s.checked, 'fr');
    assert.equal(s.focus, 'fr');
    assert.equal(s.button, 'Continuer');

    await until(async () => {
      const x = await state();
      if (x.button === 'Continue') return true;
      if (x.checked === 'fr') await page.keyboard.press('ArrowUp');
      return false;
    }, 'preview in English', 15000, state);
    const preview = await state();
    assert.equal(preview.lang, 'en');
    assert.equal(preview.checked, 'en');
    assert.equal((await a.settings()).language, null);
    assert.equal((await a.g.ui.evaluate(() => window.guppy.i18n.get())).lang, 'fr');

    await page.click('input[value=fr]');
    await until(async () => (await state()).button === 'Continuer', 'preview in French');
    await a.g.ui.evaluate(() => window.guppy.settings.set({ language: 'en' }));
    await until(async () => {
      const x = await state();
      return x.checked === 'en' && x.button === 'Continue';
    }, 'welcome follows a change made elsewhere');

    await a.g.screenshot('m87-welcome', page);
    await a.g.ui.evaluate(() => window.__TAURI__.core.invoke('test_window', { action: 'size', width: 600, height: 400 }));
    await until(async () => (await page.evaluate(() => innerWidth)) <= 600, 'window resized');
    await sleep(300);
    const fit = await page.evaluate(() => {
      const r = document.getElementById('continue').getBoundingClientRect();
      return { bottom: r.bottom, h: innerHeight, scroll: document.documentElement.scrollHeight > innerHeight };
    });
    assert.ok(fit.bottom <= fit.h && !fit.scroll, 'Continue visible without scrolling at 600x400: ' + JSON.stringify(fit));
    await a.g.screenshot('m87-welcome-small', page);

    await page.focus('input:checked');
    for (let step = 0; step < 4; step++) {
      await page.keyboard.press('Enter');
      await sleep(200);
    }
    await until(async () => (await a.settings()).language === 'en', 'language stored');
    await until(async () => (await a.tabs()).some((t) => t.url === 'guppy://home'), 'home page');
    assert.equal((await a.g.ui.evaluate(() => window.guppy.i18n.get())).lang, 'en');
  } finally {
    await a.g.close();
  }

  a = await open(dir);
  try {
    await until(async () => (await a.tabs()).some((t) => t.url === 'guppy://home'), 'home after relaunch');
    assert.equal((await a.settings()).language, 'en');
    assert.ok(!(await a.tabs()).some((t) => t.url === 'guppy://welcome'));
  } finally {
    await a.g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
