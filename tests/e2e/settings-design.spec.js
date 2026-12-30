// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp, ROOT } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(fn, label, ms = 15000) {
  const end = Date.now() + ms;
  let value;
  while (Date.now() < end) {
    value = await fn();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('timed out: ' + label);
}

const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((u, v) => v - u); return (x + 0.05) / (y + 0.05); };

const ON_PAGE = {
  searchEngine: 'input[name=engine]',
  homepage: '#homepage',
  restoreTabs: '#restore',
  autoUpdate: '#autoUpdate',
  language: '#language',
  theme: 'input[name=theme]',
  discardAfterMinutes: '#discard',
  memoryLimitMb: '#memory-limit',
  neverSleep: '#kept-list',
  adblockEnabled: '#adblockEnabled',
  adblockAllowlist: '#allow-host',
};
const ELSEWHERE = {
  bookmarksBar: 'the menu and Ctrl+Shift+B',
  bookmarksBarChosen: 'derived: set when the user shows or hides the bar',
  themeChosen: 'derived from the theme choice',
  readerFontSize: 'the reading view panel',
  readerContrast: 'the reading view panel',
};

const rustFields = () => {
  const src = fs.readFileSync(path.join(ROOT, 'src-tauri', 'src', 'settings.rs'), 'utf8');
  const body = src.match(/pub struct Settings \{([^}]*)\}/)[1];
  return [...body.matchAll(/pub (\w+):/g)].map((m) => m[1].replace(/_(\w)/g, (_, c) => c.toUpperCase()));
};

const SAVED = { searchEngine: 'google', homepage: 'https://example.test/start', restoreTabs: false, autoUpdate: false, discardAfterMinutes: 7, memoryLimitMb: 1024, neverSleep: ['music.example.org'], adblockEnabled: false, adblockAllowlist: ['news.example.org', 'tracker.test'], theme: 'light', themeChosen: true };

const seed = (settings) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-settings-design-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  const sites = {};
  for (let i = 0; i < 3; i++) sites[`site${i}.example.test`] = { camera: 'allow', microphone: 'block', geolocation: 'allow', notifications: 'block' };
  fs.writeFileSync(path.join(dir, 'permissions.json'), JSON.stringify(sites));
  return dir;
};

const openSettings = async (g) => {
  await g.ui.evaluate(() => window.guppy.tabs.create('guppy://settings'));
  const page = await until(() => g.pages().find((p) => p.url().includes('guppy.localhost/settings')), 'settings page');
  await until(() => page.evaluate('document.querySelectorAll("#perm-body tr").length === 3 && document.querySelectorAll("#allow-list li").length === 2'), 'page filled');
  return page;
};

test('settings design: every stored setting has a labelled control and keeps its value', { timeout: 180000 }, async () => {
  const dir = seed(SAVED);
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const fields = rustFields();
    assert.deepEqual([...fields].sort(), [...Object.keys(ON_PAGE), ...Object.keys(ELSEWHERE)].sort(), 'a setting was added or removed: say where the page reaches it');
    const page = await openSettings(g);
    for (const [key, selector] of Object.entries(ON_PAGE)) {
      assert.ok(await page.evaluate((s) => document.querySelector(s) !== null, selector), `${key}: no control ${selector}`);
    }
    const nameless = await page.evaluate(() => [...document.querySelectorAll('input, select, textarea, button, a[href], [role=switch]')].filter((el) => !el.closest('[hidden]')).filter((el) => {
      const byIds = (el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '').join('');
      const text = el.getAttribute('aria-label') || [...(el.labels || [])].map((l) => l.textContent).join('') || byIds || (el.matches('button, a') ? el.textContent : '') || el.title;
      return !text.trim();
    }).map((el) => el.outerHTML.slice(0, 100)));
    assert.deepEqual(nameless, [], 'controls without an accessible name');
    assert.deepEqual(await page.evaluate(() => ({
      engine: document.querySelector('input[name=engine]:checked').value,
      homepage: document.getElementById('homepage').value,
      restore: document.getElementById('restore').checked,
      auto: document.getElementById('autoUpdate').checked,
      discard: document.getElementById('discard').value,
      limit: document.getElementById('memory-limit').value,
      kept: [...document.querySelectorAll('#kept-list li span')].map((s) => s.textContent),
      adblock: document.getElementById('adblockEnabled').checked,
      allow: [...document.querySelectorAll('#allow-list li span')].map((s) => s.textContent),
      theme: document.querySelector('input[name=theme]:checked').value,
      language: document.getElementById('language').value,
    })), { engine: 'google', homepage: SAVED.homepage, restore: false, auto: false, discard: '7', limit: '1024', kept: SAVED.neverSleep, adblock: false, allow: SAVED.adblockAllowlist, theme: 'light', language: 'en' });
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')), { ...SAVED, language: 'en' }, 'opening the page writes nothing');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const AUDIT = () => {
  const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const backdrop = (el) => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] === 1) break; }
    return layers.reduceRight((under, [r, g, b, a]) => [r * a + under[0] * (1 - a), g * a + under[1] * (1 - a), b * a + under[2] * (1 - a)], [255, 255, 255]);
  };
  const seen = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.closest('[hidden]') || el.matches(':disabled, [aria-disabled=true]') || !el.getClientRects().length) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const field = el.matches('input.field, select.field') && (el.value || '').length > 0;
    if (!own && !field) continue;
    const fg = rgba(getComputedStyle(el).color);
    const bg = backdrop(el);
    const over = [fg[0] * fg[3] + bg[0] * (1 - fg[3]), fg[1] * fg[3] + bg[1] * (1 - fg[3]), fg[2] * fg[3] + bg[2] * (1 - fg[3])];
    seen.push({ el: el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + String(el.className).split(' ')[0], text: (el.textContent || el.value).trim().slice(0, 30), fg: over, bg });
  }
  return seen;
};

test('settings design: light and dark, wide and narrow, English and French: no overflow, readable contrast', { timeout: 360000 }, async () => {
  for (const [theme, language] of [['light', 'en'], ['dark', 'fr']]) {
    const dir = seed({ ...SAVED, theme });
    const g = await launchApp({ userDataDir: dir, language });
    try {
      const page = await openSettings(g);
      const session = await page.context().newCDPSession(page);
      await until(() => page.evaluate((t) => document.documentElement.dataset.theme === t, theme), 'theme ' + theme);
      for (const [width, height] of [[1280, 1000], [480, 1700]]) {
        await session.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await sleep(400);
        const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
        assert.ok(m.sw <= m.iw, `${theme}/${language}/${width}: horizontal overflow ${m.sw} > ${m.iw}`);
        const seen = (await page.evaluate(AUDIT)).map((s) => ({ ...s, ratio: ratio(s.fg, s.bg) }));
        assert.ok(seen.length > 30, `${theme}/${language}/${width}: only ${seen.length} texts measured`);
        const weak = seen.filter((s) => s.ratio < 4.5);
        assert.deepEqual(weak.map((s) => `${s.el} "${s.text}" ${s.ratio.toFixed(2)}`), [], `${theme}/${language}/${width}: text below 4.5:1`);
        await g.screenshot(`settings-${theme}-${width}`, page);
      }
      await session.send('Emulation.clearDeviceMetricsOverride');
    } finally {
      await g.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});
