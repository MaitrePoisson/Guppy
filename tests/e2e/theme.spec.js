// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { SHOTS_DIR } = require('../helpers/launch');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LONG = 'Extraordinarily-long-unbreakable-name-' + 'abcdefghij'.repeat(12);
const LONG_WORDS = 'A very long title that keeps going '.repeat(8);
const WIDTHS = [360, 600, 1100];
const PAGES = [
  ['home', 'guppy://home'],
  ['welcome', 'guppy://welcome'],
  ['settings', 'guppy://settings'],
  ['bookmarks', 'guppy://bookmarks'],
  ['history', 'guppy://history'],
  ['downloads', 'guppy://downloads'],
  ['error', `guppy://error?u=${encodeURIComponent('http://' + LONG + '.example.test/' + LONG)}&d=net::ERR_NAME_NOT_RESOLVED`],
];

function seed(dir) {
  const bookmarks = [{ id: 'f1', type: 'folder', title: LONG, parentId: null, addedAt: 1 }];
  for (let i = 0; i < 12; i++) {
    bookmarks.push({ id: `b${i}`, type: 'bookmark', title: i % 2 ? LONG : LONG_WORDS, url: `https://example.test/${LONG}/${i}`, parentId: i % 3 ? 'f1' : null, addedAt: i + 2 });
  }
  const now = Date.now();
  const history = Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, title: i % 2 ? LONG : LONG_WORDS, url: `https://example.test/${LONG}?q=${i}`, visitedAt: now - i * 3600 * 1000 * 7 }));
  const states = ['completed', 'cancelled', 'interrupted', 'completed'];
  const downloads = states.map((state, i) => ({ id: `d${i}`, name: `${LONG}.zip`, url: `https://example.test/${LONG}`, savePath: `C:/Users/someone/Downloads/${LONG}.zip`, totalBytes: 1000, receivedBytes: state === 'completed' ? 1000 : 300, state, startedAt: now - i * 1000 }));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify(bookmarks));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(history));
  fs.writeFileSync(path.join(dir, 'downloads.json'), JSON.stringify(downloads));
}

const measure = `(() => {
  const root = document.documentElement;
  const wide = [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > root.clientWidth + 1 && getComputedStyle(e).position !== 'fixed').slice(0, 3).map((e) => e.tagName + '.' + e.className + '#' + e.id);
  const small = [...document.querySelectorAll('button')].filter((b) => { const r = b.getBoundingClientRect(); return r.width > 0 && (r.height < 32 || r.width < 32); }).map((b) => (b.id || b.className) + ' ' + Math.round(b.getBoundingClientRect().width) + 'x' + Math.round(b.getBoundingClientRect().height));
  return { sw: root.scrollWidth, cw: root.clientWidth, bw: document.body.scrollWidth, wide, small };
})()`;

test('internal pages: no horizontal scroll at 360, 600 and 1100 px with long names, touch targets >= 32 px, reduced motion, forced colors', { timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-'));
  seed(dir);
  const g = await launchRaw({ language: 'en', userDataDir: dir });
  try {
    const tab = (await g.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    fs.mkdirSync(SHOTS_DIR, { recursive: true });
    for (const [name, url] of PAGES) {
      await g.evaluate(`window.guppy.tabs.navigate(${tab.id}, ${JSON.stringify(url)})`);
      const page = await g.page(`guppy.localhost/${name}`);
      for (let i = 0; i < 40 && !(await page.evaluate('document.readyState === "complete" && !document.documentElement.classList.contains("i18n-pending")')); i++) await sleep(100);
      await sleep(300);
      for (const width of WIDTHS) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 1, mobile: false });
        await sleep(150);
        const m = await page.evaluate(measure);
        assert.ok(m.sw <= m.cw && m.bw <= m.cw, `${name} at ${width} px scrolls horizontally: ${JSON.stringify(m)}`);
        assert.deepEqual(m.small, [], `${name} at ${width} px: buttons under 32 px`);
        const shot = await page.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(SHOTS_DIR, `m200-${name}-${width}.png`), Buffer.from(shot.data, 'base64'));
      }
      await page.send('Emulation.setDeviceMetricsOverride', { width: 600, height: 700, deviceScaleFactor: 1, mobile: false });

      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const moving = await page.evaluate(`[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); const secs = (v) => v.split(',').some((x) => parseFloat(x) > 0.01); return secs(s.animationDuration) && s.animationName !== 'none' || secs(s.transitionDuration); }).map((e) => e.tagName + '.' + e.className).slice(0, 5)`);
      assert.deepEqual(moving, [], `${name}: animations survive prefers-reduced-motion`);

      await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
      const focus = await page.evaluate(`(() => {
        const el = document.querySelector('button:not([hidden]):not(:disabled), input:not([type=hidden]):not(:disabled), a[href]');
        if (!el) return null;
        el.focus();
        const s = getComputedStyle(el);
        return { fc: matchMedia('(forced-colors: active)').matches, focused: document.activeElement === el, style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
      })()`);
      if (focus) {
        assert.equal(focus.fc, true, `${name}: forced-colors emulated`);
        assert.ok(focus.focused && focus.style !== 'none' && focus.width >= 2, `${name}: focus ring visible in forced colors ${JSON.stringify(focus)}`);
      }
      await page.send('Emulation.setEmulatedMedia', { features: [] });
      await page.send('Emulation.clearDeviceMetricsOverride');
    }
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
