// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchRaw } = require('../helpers/raw-cdp');
const { SHOTS_DIR, launchApp } = require('../helpers/launch');
const { startAuthServer } = require('../helpers/auth-server');
const { twoHosts } = require('../helpers/two-hosts');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const LONG = 'Extraordinarily-long-unbreakable-name-' + 'abcdefghij'.repeat(12);
const LONG_WORDS = 'A very long title that keeps going '.repeat(8);
const WIDTHS = [360, 600, 1100];
const PAGES = [
  ['home', 'guppy://home'],
  ['welcome', 'guppy://welcome'],
  ['private', 'guppy://private'],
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
        const s = getComputedStyle(el.closest('.check-row:has(.check:focus-visible)') || el);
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

function installProbes() {
  const rgba = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
  };
  const over = (t, b, alpha = t.a) => ({ r: t.r * alpha + b.r * (1 - alpha), g: t.g * alpha + b.g * (1 - alpha), b: t.b * alpha + b.b * (1 - alpha) });
  const lum = ({ r, g, b }) => [r, g, b].reduce((sum, c, i) => { const s = c / 255; return sum + [0.2126, 0.7152, 0.0722][i] * (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4); }, 0);
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const background = (el) => {
    const chain = [];
    for (let e = el; e; e = e.parentElement) chain.unshift(e);
    let base = { r: 255, g: 255, b: 255 };
    for (const e of chain) {
      const cs = getComputedStyle(e);
      const layers = [rgba(cs.backgroundColor), ...[...cs.backgroundImage.matchAll(/rgba?\([^)]+\)/g)].map((m) => rgba(m[0]))];
      for (const layer of layers) if (layer && layer.a > 0) base = over(layer, base);
    }
    return base;
  };
  const opacity = (el) => { let o = 1; for (let e = el; e; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity); return o; };
  const hasText = (el) => {
    if (/^(SCRIPT|STYLE|OPTION|SVG|TITLE)$/i.test(el.tagName) || el.closest('svg')) return false;
    if (/^(INPUT|TEXTAREA)$/.test(el.tagName)) return !!el.value && !['checkbox', 'radio', 'hidden', 'range'].includes(el.type);
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  };
  const visible = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0 && !el.closest('[hidden], .sr-only, :disabled, [aria-disabled="true"]') && opacity(el) > 0.05;
  };
  const describe = (el) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).join('.') : '');
  window.__gp = {
    measured: 0,
    contrast(root) {
      const out = [];
      for (const el of [root, ...root.querySelectorAll('*')]) {
        if (!hasText(el) || !visible(el)) continue;
        window.__gp.measured++;
        const fg = rgba(getComputedStyle(el).color);
        const bg = background(el);
        const value = ratio(over(fg, bg, fg.a * opacity(el)), bg);
        if (value < 4.5) out.push(`${describe(el)} ${value.toFixed(2)} "${(el.value || el.textContent).trim().slice(0, 30)}"`);
      }
      return out;
    },
    style(selector) {
      let probe = null;
      let el = [...document.querySelectorAll(selector)].find((e) => visible(e) && !e.matches('.btn-sm'));
      if (el && selector === '.card') {
        probe = document.createElement('div');
        probe.className = 'card';
        probe.innerHTML = '<p class="card-title">Probe</p>';
        el.parentElement.appendChild(probe);
        el = probe;
      }
      if (!el) return null;
      const cs = getComputedStyle(el);
      const result = { fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, height: Math.round(el.getBoundingClientRect().height), padding: cs.padding, borderRadius: cs.borderRadius, background: cs.backgroundColor + ' ' + cs.backgroundImage, border: cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor };
      if (probe) probe.remove();
      return result;
    },
    targets() {
      const all = [...document.querySelectorAll('button, a[href], select, .list-row, .card, .check-row, input.field')].filter(visible);
      const step = Math.max(1, Math.ceil(all.length / 14));
      return all.filter((_, i) => i % step === 0).map((el) => { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: Math.round(r.left + Math.min(r.width / 2, 40)), y: Math.round(r.top + r.height / 2), id: describe(el) }; });
    },
    elementAt: (x, y) => document.elementFromPoint(x, y),
    ring() {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const row = el.closest('.check-row, label');
      const s = getComputedStyle(el);
      const w = parseFloat(s.outlineWidth);
      const rowStyle = row && getComputedStyle(row);
      return { id: describe(el), ok: (s.outlineStyle !== 'none' && w >= 2) || (rowStyle && rowStyle.outlineStyle !== 'none' && parseFloat(rowStyle.outlineWidth) >= 2) };
    },
  };
}

const COMPONENTS = ['.btn-primary', '.btn-secondary', '.btn-danger', '.field:not(.field-sm):not([type=number]):not(select)', '.card'];
const sourceFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : /\.(css|html|js)$/.test(e.name) ? [path.join(dir, e.name)] : []);

const reference = {};

async function audit(name, p, { problems, arm }) {
  await p.evaluate(`(${installProbes})()`);
  assert.notEqual(await p.evaluate('getComputedStyle(document.documentElement).getPropertyValue("--gp-bg").trim()'), '', `${name}: theme tokens loaded`);
  await p.evaluate('document.activeElement && document.activeElement.blur()');
  if (arm) await p.evaluate(arm);
  await sleep(300);
  for (const selector of COMPONENTS) {
    const style = await p.evaluate(`window.__gp.style(${JSON.stringify(selector)})`);
    if (!style) continue;
    const seen = reference[selector];
    if (!seen) reference[selector] = { name, style };
    else assert.deepEqual(style, seen.style, `${selector} differs between ${seen.name} and ${name}`);
  }
  problems.push(...(await p.evaluate('window.__gp.contrast(document.body)')).map((f) => `${name} normal: ${f}`));
  assert.ok(await p.evaluate('window.__gp.measured') >= 1, `${name}: contrast probe measured no text`);
  await p.mouse(1, 1);
  for (const t of await p.evaluate('window.__gp.targets()')) {
    await p.mouse(t.x, t.y);
    await sleep(220);
    const failures = await p.evaluate(`(() => { const el = window.__gp.elementAt(${t.x}, ${t.y}); const target = el && (el.closest('button, a[href], select, .list-row, .card, .check-row, input.field') || el); return window.__gp.contrast(target); })()`);
    problems.push(...failures.map((f) => `${name} hover ${t.id}: ${f}`));
  }
  await p.mouse(1, 1);
  await p.evaluate('document.activeElement && document.activeElement.blur()');
  let rings = 0;
  for (let i = 0; i < 10; i++) {
    await p.tab();
    await sleep(220);
    const ring = await p.evaluate('window.__gp.ring()');
    if (!ring) continue;
    rings++;
    if (!ring.ok) problems.push(`${name} focus: no ring of 2 px on ${ring.id}`);
    problems.push(...(await p.evaluate('window.__gp.contrast(document.activeElement)')).map((f) => `${name} focus: ${f}`));
  }
  assert.ok(rings > 0, `${name}: Tab reached no element`);
}

test('theme: no old variable names left, components look the same on every internal page, text passes AA in normal, hover and focus states, focus ring is visible', { timeout: 420000 }, async () => {
  const root = path.join(__dirname, '..', '..');
  const files = [...sourceFiles(path.join(root, 'src')), path.join(root, 'index.html'), path.join(root, 'styles.css'), path.join(root, 'renderer.js')];
  const old = /var\(\s*--(bg|surface|text-2|radius)\b|(^|[\s{;])--(bg|surface|text-2|radius)\s*:/m;
  assert.deepEqual(files.filter((f) => old.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f)), [], 'old variable names survive');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-'));
  seed(dir);
  const g = await launchRaw({ language: 'en', userDataDir: dir });
  const problems = [];
  try {
    const tab = (await g.evaluate('window.guppy.tabs.list()')).find((t) => t.active);
    for (const [name, url] of PAGES) {
      await g.evaluate(`window.guppy.tabs.navigate(${tab.id}, ${JSON.stringify(url)})`);
      const page = await g.page(`guppy.localhost/${name}`);
      for (let i = 0; i < 40 && !(await page.evaluate('document.readyState === "complete" && !document.documentElement.classList.contains("i18n-pending")')); i++) await sleep(100);
      await sleep(300);
      await page.send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 1, mobile: false });

      const raw = {
        evaluate: (code) => page.evaluate(code),
        mouse: (x, y) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }),
        tab: async () => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); },
      };
      await audit(name, raw, { problems, arm: name === 'history' ? 'document.getElementById("clear").click()' : null });
      await page.send('Emulation.clearDeviceMetricsOverride');
    }
    assert.ok(Object.keys(reference).length === COMPONENTS.length, `every component seen on some page: ${Object.keys(reference)}`);
    assert.deepEqual(problems, [], 'theme problems');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('theme: the sign-in, permission and find windows use the same components and pass the AA, hover and focus checks', { timeout: 300000 }, async () => {
  assert.ok(reference['.btn-primary'], 'runs after the internal pages test');
  const auth = await startAuthServer();
  const hosts = await twoHosts(() => '<title>Top</title><body>top</body>');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-theme-'));
  const g = await launchApp({ language: 'en', userDataDir: dir });
  const problems = [];
  const until = async (fn, label) => {
    for (let i = 0; i < 200; i++) { const value = await fn().catch(() => null); if (value) return value; await sleep(100); }
    throw new Error('timed out: ' + label);
  };
  const windowOf = (part, ready) => until(async () => { const found = g.pages().find((x) => x.url().includes(part)); return found && (await found.evaluate(ready)) ? found : null; }, part);
  const gone = (part) => until(async () => !g.pages().some((x) => x.url().includes(part)), `${part} closed`);
  const adapt = (x) => ({ evaluate: (code) => x.evaluate(code), mouse: (a, b) => x.mouse.move(a, b), tab: () => x.keyboard.press('Tab') });
  try {
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    await until(async () => (await tabs()).find((t) => t.active)?.title === 'Home', 'home');
    const id = (await tabs()).find((t) => t.active).id;
    const go = (url) => g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, url]);

    await go(auth.url + '/');
    const signIn = await windowOf('auth.html', "document.getElementById('prompt').textContent !== ''");
    await audit('auth', adapt(signIn), { problems });
    await signIn.evaluate(() => document.getElementById('cancel').click());
    await gone('auth.html');

    await go(hosts.resources + '/');
    await until(async () => (await tabs()).every((t) => !t.loading), 'page loaded');
    const site = await g.page(hosts.resources + '/');
    const asked = site.evaluate("new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve('position'), (e) => resolve('code ' + e.code), { timeout: 3000 }))").catch(() => null);
    const prompt = await windowOf('permission.html', "document.getElementById('question').textContent !== ''");
    await audit('permission', adapt(prompt), { problems });
    await prompt.evaluate(() => document.getElementById('block').click());
    await gone('permission.html');
    await asked;

    await go(hosts.page + '/');
    await until(async () => (await tabs()).every((t) => !t.loading), 'page loaded');
    await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_shortcut', { chord: 'ctrl+f' }));
    const bar = await windowOf('find.html', "document.querySelector('[data-i18n-placeholder]').placeholder !== ''");
    await audit('find', adapt(bar), { problems });
    assert.deepEqual(problems, [], 'theme problems in the small windows');
  } finally {
    await g.close().catch(() => {});
    await auth.close();
    hosts.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
