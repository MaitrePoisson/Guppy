// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'reader');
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

const P1 = 'BODY-ONE The harbour authority published its yearly survey on Tuesday, and the figures show that the tidal gardens along the northern quay recovered faster than anyone had predicted.';
const P2 = 'BODY-TWO Volunteers counted more than forty species of salt tolerant plants, and the survey team expects the number to keep growing as the channels are cleared every spring.';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const ARABIC = Array(6).fill('\u0627\u0644\u0633\u0644\u0627\u0645 \u0639\u0644\u064a\u0643\u0645 \u0648\u0631\u062d\u0645\u0629 \u0627\u0644\u0644\u0647').join(' ');
const JAPANESE = Array(15).fill('\u3053\u3093\u306b\u3061\u306f\u4e16\u754c').join('');

const html = (title, body, { head = '', attrs = 'lang="en"' } = {}) => `<!doctype html><html ${attrs}><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
const article = (inner, title = '<h1>Dynamic article</h1>') => `<nav>NOISE-MENU <a href="/">Home</a></nav><main><article>${title}<p>${P1}</p><p>${P2}</p>${inner}</article></main><footer>NOISE-FOOTER</footer>`;

let server;
let dir;
let g;
let base;
let port;
const timers = [];
const sockets = [];
const errors = [];
const watched = new WeakSet();

const PAGES = {
  '/title-html': () => html('&lt;img src=x onerror=window.__pwn=1&gt; Title', article('', '<h1>&lt;b&gt;Bold&lt;/b&gt; &amp; <i>Italic</i> <img src="x" onerror="window.__pwn=2"> end</h1>')),
  '/base': () => html('Base href', article(`<p><a href="rel.html">REL-LINK</a> <img src="pic.svg" alt="REL-PIC"></p>`, '<h1>Base href</h1>'), { head: `<base href="${base}/sub/">` }),
  '/jslinks': () => html('Script links', article(['javascript:window.__pwn=1', 'JaVaScRiPt:window.__pwn=2', '&#x6a;avascript:window.__pwn=3', ' \tjavascript:window.__pwn=4', 'java&#10;script:window.__pwn=5', 'data:text/html,<script>window.__pwn=6</script>', 'vbscript:msgbox(1)', 'file:///C:/Windows/win.ini', 'guppy://settings'].map((u, i) => `<p><a href="${u}">JS-LINK-${i}</a> text of the link number ${i} that is long enough to be a real paragraph of the article here.</p>`).join('') + '<p><a href="/no-h1.html">SAFE-LINK</a></p>', '<h1>Script links</h1>')),
  '/frames': () => html('Frames', article(`<iframe srcdoc="<p>NOISE-IFRAME-A</p>"></iframe><iframe src="/article-noisy.html"></iframe><p><object data="/x">NOISE-OBJECT</object><embed src="/x"></p>`, '<h1>Frames</h1>')),
  '/rtl': () => html('RTL page', `<main><article><h1>RTL page</h1><p>RTL-ONE ${ARABIC}</p><p>RTL-TWO ${ARABIC}</p><ul><li>${ARABIC}</li></ul></article></main>`, { attrs: 'lang="ar" dir="rtl"' }),
  '/cjk': () => html('CJK page', `<main><article><h1>CJK page</h1><p>JA-ONE ${JAPANESE}</p><p>JA-TWO ${JAPANESE}</p><p>${JAPANESE}</p><p>${JAPANESE}</p></article></main>`, { attrs: 'lang="ja"' }),
  '/badlang': () => html('Bad lang', article('', '<h1>Bad lang</h1>'), { attrs: `lang='en"><img src=x onerror=window.__pwn=9>'` }),
  '/huge-title': () => html('Huge ' + 'Harbour '.repeat(600), article('', '<h1>' + 'Harbour '.repeat(600) + '</h1>')),
  '/huge-word-title': () => html('Huge word', article('', '<h1>' + 'X'.repeat(3000) + '</h1>')),
  '/nospace': () => html('No space', article(`<p>NOSPACE-ONE ${'Z'.repeat(20000)}</p><p><a href="http://127.0.0.1/${'a'.repeat(3000)}">${'L'.repeat(3000)}</a></p>`, '<h1>No space</h1>')),
  '/mutating': () => html('Mutating', article('', '<h1>Mutating</h1>') + `<script>setTimeout(() => { document.querySelector('main').textContent = 'CHANGED-LATER ' + 'x'.repeat(200); document.title = 'Changed title'; }, 1800)</script>`),
  '/redirecting': () => html('Redirecting article', article('', '<h1>Redirecting article</h1>') + `<script>setTimeout(() => location.replace('/no-h1.html'), 150)</script>`),
  '/giant-block': () => html('Giant block', `<main><article><h1>Giant block</h1><p>GIANT-ONE ${'The quay was quiet. '.repeat(160000)}</p></article></main>`),
  '/long': () => html('Very long page', `<main><article><h1>Very long page</h1>${Array.from({ length: 12000 }, (_, i) => `<p>PARA-${i} ${'The survey volunteers walked the quay at dawn and counted every plant they could find. '.repeat(2)}</p>\n`).join('')}</article></main>`),
  '/scrolled': () => html('Scrolled page', article(`<div style="height:9000px">spacer</div><p>${P2}</p>`, '<h1>Scrolled page</h1>')),
};

before(async () => {
  server = http.createServer((request, response) => {
    const route = request.url.split(/[#?]/)[0];
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (route === '/late') {
      response.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Late page</title></head><body><main><article><h1>Late page</h1><p>${P1}</p>`);
      timers.push(setTimeout(() => response.end(`<p>${P2}</p><p>LATE-END ${P2}</p></article></main></body></html>`), 2500));
      return;
    }
    if (route.endsWith('.svg')) {
      response.setHeader('content-type', 'image/svg+xml');
      return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#789"/></svg>');
    }
    if (route.endsWith('.png')) {
      response.setHeader('content-type', 'image/png');
      return response.end(PIXEL);
    }
    if (PAGES[route]) return response.end(PAGES[route]());
    const file = path.join(FIXTURES, path.basename(route));
    if (!route.endsWith('.html') || !fs.existsSync(file)) { response.statusCode = 404; return response.end('<title>Not found</title>not found'); }
    if (route === '/trusted.html') response.setHeader('content-security-policy', "require-trusted-types-for 'script'");
    response.end(fs.readFileSync(file));
  });
  server.on('connection', (socket) => sockets.push(socket));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-reader-review-'));
  g = await launchApp({ language: 'en', userDataDir: dir });
  await until(async () => (await active())?.title === 'Home', 'home');
});

after(async () => {
  await g?.close().catch(() => {});
  for (const timer of timers) clearTimeout(timer);
  for (const socket of sockets) socket.destroy();
  server?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

const invokeOn = (app, command, args = {}) => app.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
const invoke = (command, args = {}) => invokeOn(g, command, args);
const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
const active = async () => (await tabs()).find((t) => t.active);
const toggle = () => g.ui.evaluate(() => window.guppy.reader.toggle());
const press = (chord) => invoke('test_shortcut', { chord });
const labels = async () => (await invoke('test_state')).webviews.map((w) => w.label).sort();
const settings = () => invoke('settings_get');

const watch = () => {
  for (const page of g.pages()) {
    if (watched.has(page) || !/tauri\.localhost|guppy\.localhost/.test(page.url())) continue;
    watched.add(page);
    page.on('pageerror', (error) => errors.push(`${page.url()}: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(`${page.url()}: ${message.text()}`); });
  }
};

const readerPages = () => g.pages().filter((p) => p.url().includes('guppy.localhost/reader'));
const readerPage = () => until(async () => {
  watch();
  const page = readerPages().find((p) => !p.isClosed());
  return page && (await page.evaluate(() => document.readyState === 'complete' && document.getElementById('reader').children.length > 0)) ? page : null;
}, 'reader page drawn');

const go = async (route) => {
  const id = (await active()).id;
  await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + route]);
  await until(async () => { const t = await active(); return t.url === base + route && !t.loading; }, `${route} loaded`);
  return id;
};

const enter = async (route) => {
  const id = await go(route);
  assert.deepEqual(await toggle(), { state: 'entered' }, `${route} enters`);
  await until(async () => (await active()).reader, 'tab on the reader page');
  return { id, page: await readerPage() };
};

const leave = async (page) => {
  await page.keyboard.press('Escape');
  await until(async () => !(await active()).reader, 'Escape leaves');
};

const recover = async () => {
  try { if ((await active()).reader) await toggle(); } catch {}
  await sleep(300);
};

const run = async (problems, name, fn) => {
  try { await fn(); } catch (error) { problems.push(`${name}: ${error.message}`); await recover(); }
};

const fresh = async () => {
  if (await invoke('split_state').catch(() => null)) { await press('ctrl+shift+s'); await sleep(500); }
  const old = await tabs();
  const id = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
  await until(async () => (await active())?.id === id, 'new tab active');
  for (const t of old) await g.ui.evaluate((i) => window.guppy.tabs.close(i), t.id).catch(() => {});
  await until(async () => (await tabs()).length === 1, 'single tab');
  await invoke('settings_set', { patch: { readerFontSize: 18, readerContrast: 'normal' } });
  errors.length = 0;
  watch();
  return id;
};

const metrics = (page) => page.evaluate(() => {
  const root = document.documentElement;
  const box = (el) => el.getBoundingClientRect();
  return {
    title: document.title, h1: document.querySelector('article h1')?.textContent ?? null,
    text: document.getElementById('reader').textContent, scroll: root.scrollWidth, client: root.clientWidth, inner: innerWidth,
    outside: [...document.querySelectorAll('.reader-body img, .reader-body figure, .reader-body p, .reader-body ol, .reader-body ul, .reader-body table, .reader-body pre')].filter((el) => box(el).right > root.clientWidth + 1).map((el) => el.localName),
    bad: document.querySelectorAll('.reader-body script, .reader-body iframe, .reader-body form, .reader-body style, .reader-body object, .reader-body embed, .reader-body [onclick], .reader-body [onerror], .reader-body [style]').length,
    count: Object.fromEntries(['ol li', 'table td', 'pre', 'img', 'figure', 'a', 'h2'].map((s) => [s, document.querySelectorAll(`.reader-body ${s}`).length])),
    unsafe: [...document.querySelectorAll('.reader-body a')].filter((a) => !/^(https?|mailto):/i.test(a.href)).map((a) => a.href),
    pwn: window.__pwn ?? null,
  };
});

const LAYOUTS = [
  { route: '/article-noisy.html', h1: 'The tidal garden', must: ['BODY-ONE', 'SUBTITLE-ONE'] },
  { route: '/article-header.html', h1: 'The tidal garden', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/aspnet.html', h1: 'Salt harvest', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/blog.html', h1: 'Salt notes', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/soup.html', h1: 'Notes on salt', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/lang-fr.html', h1: 'Le jardin', must: ['SOUSTI'] },
  { route: '/wide.html', h1: 'Wide things', must: ['BODY-ONE', 'BODY-THREE'], count: { 'table td': 10, pre: 1, img: 1 } },
  { route: '/lazy.html', h1: 'Lazy pictures', must: ['BODY-ONE', 'BODY-TWO'] },
  { route: '/trusted.html', h1: 'Trusted types', must: ['BODY-ONE', 'BODY-TWO'] },
  { route: '/main-aside.html', h1: 'Dock lights', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/comments.html', h1: 'Rope knots', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
  { route: '/table-list.html', h1: 'Tide table', must: ['BODY-ONE', 'BODY-TWO', 'LIST-FIRST', 'LIST-THIRD', 'CELL-MON', 'TABLE-CAPTION'], count: { 'ol li': 3, 'table td': 6 } },
  { route: '/nested-div.html', h1: 'Nested boxes', must: ['BODY-ONE', 'BODY-TWO', 'BODY-THREE'] },
  { route: '/docs-code.html', h1: 'Survey API reference', must: ['BODY-ONE', 'BODY-TWO', 'CODE-LINE', 'CODE-LINE-TWO', 'LINK-NEXT'], count: { pre: 2 } },
  { route: '/gallery.html', h1: 'Photo gallery', must: ['BODY-ONE', 'BODY-TWO', 'CAPTION-1 ', 'CAPTION-40'], count: { figure: 40, img: 40 } },
  { route: '/no-h1.html', h1: 'Untitled walk', must: ['BODY-ONE', 'BODY-TWO', 'SUBTITLE-ONE'] },
];

test('fifteen article layouts open in the reading view without noise or sideways scrolling and leave cleanly', { timeout: 240000 }, async () => {
  await fresh();
  const problems = [];
  for (const layout of LAYOUTS) {
    await run(problems, layout.route, async () => {
      const { page } = await enter(layout.route);
      const before = await labels();
      const m = await metrics(page);
      assert.ok(m.h1 && m.h1.startsWith(layout.h1), `title ${JSON.stringify(m.h1)}`);
      for (const wanted of layout.must) assert.ok(m.text.includes(wanted), `missing ${wanted}`);
      assert.ok(!/NOISE-/.test(m.text), `noise: ${m.text.match(/NOISE-[A-Z]+/)}`);
      assert.equal(m.bad, 0, 'active elements left');
      assert.ok(m.scroll <= m.client, `sideways scroll ${m.scroll} > ${m.client}`);
      assert.deepEqual(m.outside, [], 'blocks stick out');
      for (const [selector, n] of Object.entries(layout.count ?? {})) assert.equal(m.count[selector], n, selector);
      const session = await page.context().newCDPSession(page);
      try {
        await session.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 700, deviceScaleFactor: 1, mobile: false });
        const narrow = await until(async () => { const r = await metrics(page); return r.inner === 360 ? r : null; }, '360 px applied');
        assert.ok(narrow.scroll <= narrow.client, `360 px: sideways scroll ${narrow.scroll} > ${narrow.client}`);
        assert.deepEqual(narrow.outside, [], '360 px: blocks stick out');
      } finally {
        await session.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      }
      await g.screenshot(`review-layout-${layout.route.slice(1).replace('.html', '')}`, page).catch(() => {});
      await leave(page);
      assert.equal((await active()).url, base + layout.route);
      assert.deepEqual(await labels(), before, 'no webview added or lost');
    });
  }
  assert.deepEqual(errors, [], 'page errors');
  assert.deepEqual(problems, []);
});

test('entering and leaving twenty times by button and Escape leaves no webview, keeps the history clean and frees the article with the tab', { timeout: 240000 }, async () => {
  const id = await fresh();
  const problems = [];
  const origin = base + '/article-noisy.html';
  try {
    await go('/article-noisy.html');
    const before = await labels();
    for (let i = 0; i < 20; i++) {
      await run(problems, `cycle ${i}`, async () => {
        await g.ui.evaluate(() => document.getElementById('reader').click());
        await until(async () => (await active()).reader, 'entered by the toolbar button');
        const page = await readerPage();
        assert.ok(await page.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('BODY-ONE')), 'content drawn');
        if (i % 3 === 0) await page.keyboard.press('Escape');
        else if (i % 3 === 1) await page.evaluate(() => document.getElementById('exit').click());
        else await g.ui.evaluate(() => document.getElementById('reader').click());
        await until(async () => !(await active()).reader && (await active()).url === origin && !(await active()).loading, 'left');
        assert.deepEqual(await labels(), before, 'webviews changed');
      });
      if (problems.length > 3) break;
    }
    assert.equal(await invoke('test_reader_has', { id }), true, 'the store keeps one article for the live tab');
    await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
    await until(async () => (await active()).url === 'guppy://home', 'one Back goes before the article, no reading entries piled up').catch((e) => problems.push(e.message));
    assert.deepEqual(errors, [], 'page errors');
  } finally {
    const extra = await g.ui.evaluate(() => window.guppy.tabs.create('guppy://home'));
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), id).catch(() => {});
    await until(async () => !(await invoke('test_reader_has', { id })), 'article freed with its tab').catch((e) => problems.push(e.message));
    await until(async () => (await active())?.id === extra, 'other tab active').catch(() => {});
  }
  assert.deepEqual(problems, []);
});

const prefs = (page) => page.evaluate(() => ({
  px: parseInt(getComputedStyle(document.querySelector('.reader-body p')).fontSize, 10), label: document.getElementById('size').textContent,
  contrast: document.documentElement.dataset.readerContrast, bg: getComputedStyle(document.body).backgroundColor,
  smallerOff: document.getElementById('smaller').disabled, largerOff: document.getElementById('larger').disabled,
}));

test('size 14 to 28 and back and the contrast toggled again and again stay bounded, live and saved, and invalid values are refused', { timeout: 240000 }, async () => {
  await fresh();
  const problems = [];
  const file = path.join(dir, 'settings.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  try {
    const { page } = await enter('/table-list.html');
    const click = (id) => page.evaluate((i) => document.getElementById(i).click(), id);
    const settle = async (size, contrast) => {
      await until(async () => { const p = await prefs(page); return p.px === size && p.contrast === contrast; }, `shown ${size} ${contrast}`);
      await until(async () => { const s = await settings(); return s.readerFontSize === size && s.readerContrast === contrast; }, `saved ${size} ${contrast}`);
      await until(async () => { const s = saved(); return s.readerFontSize === size && s.readerContrast === contrast; }, `settings.json ${size} ${contrast}`);
    };
    let contrast = 'normal';
    let size = 18;
    for (let round = 0; round < 3; round++) {
      for (const direction of ['larger', 'smaller']) {
        const target = direction === 'larger' ? 28 : 14;
        while (size !== target) {
          size += direction === 'larger' ? 2 : -2;
          if (size % 6 === 0) contrast = contrast === 'normal' ? 'high' : 'normal';
          if (size % 6 === 0) await page.evaluate((c) => document.querySelector(`[data-contrast=${c}]`).click(), contrast);
          await click(direction === 'larger' ? 'larger' : 'smaller');
          await run(problems, `${direction} to ${size} ${contrast}`, () => settle(size, contrast));
          if (problems.length > 3) throw new Error('too many failures: ' + problems.join(' | '));
        }
      }
    }
    assert.equal((await prefs(page)).smallerOff, true, 'smaller disabled at 14');
    await page.evaluate(() => { for (let i = 0; i < 12; i++) document.getElementById('larger').click(); });
    await run(problems, 'burst larger', () => settle(28, contrast));
    assert.equal((await prefs(page)).largerOff, true, 'larger disabled at 28');
    await page.evaluate(() => { for (let i = 0; i < 12; i++) document.getElementById('smaller').click(); });
    await run(problems, 'burst smaller', () => settle(14, contrast));
    await page.evaluate(() => { for (let i = 0; i < 6; i++) { document.getElementById('larger').click(); document.querySelector(`[data-contrast=${document.documentElement.dataset.readerContrast === 'high' ? 'normal' : 'high'}]`).click(); document.getElementById('smaller').click(); } });
    await sleep(800);
    const s = await settings();
    const shown = await prefs(page);
    assert.deepEqual([shown.px, shown.contrast], [s.readerFontSize, s.readerContrast], 'the page shows what is saved after a mixed burst');
    assert.ok(s.readerFontSize >= 14 && s.readerFontSize <= 28 && s.readerFontSize % 2 === 0, 'in bounds');

    await invoke('settings_set', { patch: { readerFontSize: 20, readerContrast: 'high' } });
    await settle(20, 'high');
    const bad = [15, 30, 12, 0, -2, 18.5, '18', null, true, 1e9, -1e9, [18], { a: 1 }, 'NaN', 4294967316, 20.0000001];
    for (const value of bad) {
      const refused = await invoke('settings_set', { patch: { readerFontSize: value } }).then(() => false, () => true);
      assert.ok(refused, `readerFontSize ${JSON.stringify(value)} is refused`);
    }
    for (const value of ['neon', '', 'HIGH', ' high', null, 1, ['high'], { a: 1 }, true]) {
      const refused = await invoke('settings_set', { patch: { readerContrast: value } }).then(() => false, () => true);
      assert.ok(refused, `readerContrast ${JSON.stringify(value)} is refused`);
    }
    await invoke('settings_set', { patch: { readerFontSize: 99, readerContrast: 'high' } }).catch(() => {});
    await sleep(500);
    const after = await settings();
    assert.deepEqual([after.readerFontSize, after.readerContrast], [20, 'high'], 'refused values change nothing');
    await settle(20, 'high');
    const fromPage = await page.evaluate(() => window.guppyInternal.settings.set({ readerFontSize: 999 }).then(() => 'accepted', () => 'refused'));
    assert.equal(fromPage, 'refused', 'the reading page cannot save an invalid size either');
    await settle(20, 'high');
    await g.screenshot('review-reader-20-high', page).catch(() => {});
    assert.deepEqual(errors, [], 'page errors');
  } finally {
    await recover();
    await invoke('settings_set', { patch: { readerFontSize: 18, readerContrast: 'normal' } }).catch(() => {});
  }
  assert.deepEqual(problems, []);
});

test('reload, duplicated tab, a followed link and Back, restored session, private window, split view and a very long page', { timeout: 240000 }, async () => {
  const problems = [];
  const origin = base + '/docs-code.html';

  await run(problems, 'reload', async () => {
    await fresh();
    const { id, page } = await enter('/docs-code.html');
    for (const how of ['f5', 'ctrl+r', 'ctrl+shift+r', 'ctrl+f5', 'reload']) {
      if (how === 'reload') await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'reload'), id);
      else assert.equal(await press(how), true, `${how} is bound`);
      await sleep(700);
      const state = await until(async () => (await active()).reader && !(await active()).loading, `${how}: still the reading view`).then(() => readerPage());
      const view = await state.evaluate(() => window.guppyInternal.reader.get());
      assert.equal(view.status, 'ok', `${how}: article kept (${view.status})`);
      assert.ok(await state.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('CODE-LINE')), `${how}: content drawn`);
      assert.equal((await active()).url, origin, `${how}: address`);
    }
    assert.ok(page);
    await leave(await readerPage());
  });

  await run(problems, 'duplicate', async () => {
    const id = await fresh();
    const { page } = await enter('/docs-code.html');
    await g.ui.evaluate(([i, x, y]) => window.guppy.tabs.menu(i, x, y), [id, 40, 20]);
    await until(async () => (await invoke('test_context_menu'))?.entries, 'tab menu');
    assert.equal(await invoke('test_context_pick', { id: 'tab.duplicate' }), true);
    const copy = await until(async () => { const l = await tabs(); return l.length === 2 ? l.find((t) => t.id !== id) : null; }, 'duplicate created');
    await until(async () => { const t = (await tabs()).find((x) => x.id === copy.id); return !t.loading && t.url === origin; }, 'duplicate loaded on the origin');
    const t = (await tabs()).find((x) => x.id === copy.id);
    assert.equal(t.reader, false, 'a duplicate is the page, not a reading view');
    assert.equal(await invoke('test_reader_has', { id: copy.id }), false, 'no article for the copy');
    assert.equal(await invoke('test_reader_has', { id }), true, 'the source keeps its article');
    assert.ok(await page.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('CODE-LINE')), 'the source still reads');
    await g.ui.evaluate((i) => window.guppy.tabs.activate(i), copy.id);
    await until(async () => (await active()).id === copy.id, 'copy active');
    assert.deepEqual(await toggle(), { state: 'entered' }, 'the copy can enter the reading view');
    await readerPage();
    for (const target of ['guppy://reader', 'guppy://reader?u=', 'guppy://reader?u=javascript:alert(1)', 'guppy://reader?u=file:///C:/Windows/win.ini', 'guppy://reader?u=' + encodeURIComponent('guppy://settings')]) {
      const created = await g.ui.evaluate((u) => window.guppy.tabs.create(u), target);
      await until(async () => (await active())?.id === created, `tab ${target}`);
      const stuck = await until(async () => {
        for (const p of readerPages()) if (!p.isClosed() && await p.evaluate(() => !!document.querySelector('.reader-state')).catch(() => false)) return p;
        return null;
      }, `missing view for ${target}`, 8000).catch(() => null);
      if (!stuck) { problems.push(`${target}: no missing view shown`); }
      else {
        const before = (await active()).url;
        await stuck.keyboard.press('Escape');
        await sleep(1200);
        const now = await active();
        if (now.url === before && now.reader) problems.push(`${target}: Escape and the Back button do nothing, the tab stays stuck on the missing view`);
      }
      await g.ui.evaluate((i) => window.guppy.tabs.close(i), created).catch(() => {});
      await until(async () => (await tabs()).length === 2, 'tab closed');
    }
  });

  await run(problems, 'followed link and Back', async () => {
    const id = await fresh();
    const { page } = await enter('/docs-code.html');
    await page.evaluate(() => [...document.querySelectorAll('.reader-body a')].find((a) => a.textContent === 'LINK-NEXT').click());
    await until(async () => { const t = await active(); return !t.reader && t.url === base + '/no-h1.html' && !t.loading; }, 'link followed in the same tab');
    assert.equal((await tabs()).length, 1, 'no new tab');
    await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
    await until(async () => (await active()).reader, 'Back returns to the reading view');
    const view = await readerPage();
    await until(async () => view.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('CODE-LINE')), 'with its content');
    await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'forward'), id);
    await until(async () => { const t = await active(); return !t.reader && t.url === base + '/no-h1.html'; }, 'Forward goes to the followed page');
    await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
    await until(async () => (await active()).reader, 'Back again');
    await leave(await readerPage());
    assert.equal((await active()).url, origin);
    await g.ui.evaluate((i) => window.guppy.tabs.action(i, 'back'), id);
    await until(async () => (await active()).url === 'guppy://home', 'the history holds no stray reading entry');
  });

  await run(problems, 'session', async () => {
    const sdir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-reader-session-'));
    let a;
    try {
      a = await launchApp({ language: 'en', userDataDir: sdir });
      const tabsOf = () => a.ui.evaluate(() => window.guppy.tabs.list());
      const first = (await until(async () => (await tabsOf()).find((t) => t.active), 'first tab')).id;
      await a.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [first, origin]);
      await until(async () => (await tabsOf()).find((t) => t.id === first && t.url === origin && !t.loading), 'article loaded');
      await a.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/article-noisy.html');
      await a.ui.evaluate(([i]) => window.guppy.tabs.activate(i), [first]);
      assert.deepEqual(await a.ui.evaluate(() => window.guppy.reader.toggle()), { state: 'entered' });
      await until(async () => (await tabsOf()).find((t) => t.id === first).reader, 'reading in the first tab');
      await sleep(600);
      await a.close();
      a = null;
      const stored = JSON.parse(fs.readFileSync(path.join(sdir, 'settings.json'), 'utf8'));
      fs.writeFileSync(path.join(sdir, 'settings.json'), JSON.stringify({ ...stored, readerFontSize: 99, readerContrast: 'neon' }));
      a = await launchApp({ language: 'en', userDataDir: sdir });
      const restored = await until(async () => { const l = await tabsOf(); return l.some((t) => t.url === origin) && l.every((t) => !t.loading) ? l : null; }, 'tabs restored');
      const count = restored.length;
      const s = await invokeOn(a, 'settings_get');
      assert.deepEqual([s.readerFontSize, s.readerContrast], [18, 'normal'], 'invalid hand-edited values fall back to the defaults');
      const tab = restored.find((t) => t.url === origin);
      if (tab.reader) {
        const reading = await until(async () => a.pages().find((p) => p.url().includes('guppy.localhost/reader') && !p.isClosed()), 'reader page');
        await until(async () => reading.evaluate(() => document.querySelector('.reader-state')), 'missing state');
        assert.equal(await reading.evaluate('document.activeElement.textContent'), 'Back to the page');
        await reading.evaluate('document.activeElement.click()');
        await until(async () => { const t = (await tabsOf()).find((x) => x.id === tab.id); return !t.reader && t.url === origin; }, 'way back works after a restart');
      }
      assert.equal((await tabsOf()).length, count, 'no tab added');
      assert.equal(await invokeOn(a, 'test_reader_has', { id: tab.id }), false, 'no article survives a restart');
    } finally {
      if (a) await a.close().catch(() => {});
      fs.rmSync(sdir, { recursive: true, force: true });
    }
  });

  await run(problems, 'private window', async () => {
    await fresh();
    const winId = await invoke('test_private_window');
    try {
      const ui = await until(async () => {
        for (const p of g.pages().filter((x) => x.url().includes('tauri.localhost'))) {
          if ((await p.evaluate(() => window.__TAURI__.core.invoke('window_id')).catch(() => null)) === winId) return p;
        }
        return null;
      }, 'private window interface');
      const list = () => ui.evaluate(() => window.guppy.tabs.list());
      const current = async () => (await list()).find((t) => t.active);
      await until(async () => (await current())?.id, 'private tab');
      const tabId = (await current()).id;
      await ui.evaluate(([i, u]) => window.__TAURI__.core.invoke('nav_go', { id: i, input: u }), [tabId, base + '/docs-code.html']);
      await until(async () => { const t = await current(); return t.title === 'Survey API reference' && !t.loading; }, 'article loaded');
      const historyBefore = (await invoke('history_list', {})).length;
      assert.deepEqual(await ui.evaluate(() => window.guppy.reader.toggle()), { state: 'entered' });
      const page = await until(async () => readerPages().find((p) => !p.isClosed()), 'private reader page');
      await until(async () => page.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('CODE-LINE')), 'article drawn');
      await page.evaluate(() => document.querySelector('[data-contrast=high]').click());
      await until(async () => (await settings()).readerContrast === 'high', 'settings shared');
      await invoke('settings_set', { patch: { readerContrast: 'normal' } });
      await page.keyboard.press('Escape');
      await until(async () => !(await current()).reader, 'Escape leaves in the private window');
      assert.equal((await invoke('history_list', {})).length, historyBefore, 'nothing recorded');
      await ui.evaluate(() => window.guppy.reader.toggle());
      await until(async () => (await current()).reader, 'entered again');
      assert.equal(await invoke('test_reader_has', { id: tabId }), true);
      await invoke('test_window', { action: 'close', window: `win-${winId}` });
      await until(async () => !(await invoke('test_reader_has', { id: tabId })), 'private article freed with its window');
    } finally {
      await invoke('test_window', { action: 'close', window: `win-${winId}` }).catch(() => {});
    }
  });

  await run(problems, 'split view', async () => {
    const first = await fresh();
    await go('/article-noisy.html');
    const second = await g.ui.evaluate((u) => window.guppy.tabs.create(u), base + '/docs-code.html');
    await until(async () => { const t = (await tabs()).find((x) => x.id === second); return t && !t.loading && t.title === 'Survey API reference'; }, 'second tab loaded');
    await press('ctrl+shift+s');
    const view = await until(async () => { const v = await invoke('split_state'); return v?.shown ? v : null; }, 'split view open');
    const panes = [view.left, view.right];
    assert.deepEqual([...panes].sort(), [first, second].sort());
    const reading = async (id) => (await tabs()).find((t) => t.id === id).reader;
    const side = async (id) => { await invoke('test_focus', { label: 'tab-' + id }); await until(async () => (await active()).id === id, `pane ${id} active`); };
    const before = await labels();
    await side(panes[0]);
    await press('ctrl+alt+r');
    await until(async () => reading(panes[0]), 'first pane reads');
    assert.equal(await reading(panes[1]), false, 'the other pane is untouched');
    await side(panes[1]);
    await press('ctrl+alt+r');
    await until(async () => reading(panes[1]), 'second pane reads too');
    assert.equal(await reading(panes[0]), true, 'the first pane still reads');
    await until(async () => readerPages().length === 2, 'two reading pages');
    for (const p of readerPages()) assert.ok(await p.evaluate(() => document.querySelector('.reader-body')?.textContent.length > 100), 'each pane draws its article');
    assert.deepEqual(await labels(), before, 'no webview added');
    await g.screenshot('review-split-both-reading').catch(() => {});
    const second_page = readerPages().find((p) => p.evaluate(() => document.querySelector('.reader-body')?.textContent.includes('CODE-LINE')).catch(() => false));
    assert.ok(second_page);
    await press('ctrl+alt+r');
    await until(async () => !(await reading(panes[1])), 'only the active pane leaves');
    assert.equal(await reading(panes[0]), true, 'the other pane keeps reading');
    await side(panes[0]);
    await press('ctrl+alt+r');
    await until(async () => !(await reading(panes[0])), 'first pane leaves');
    await press('ctrl+shift+s');
    await until(async () => !(await invoke('split_state')), 'split closed');
    await g.ui.evaluate((i) => window.guppy.tabs.close(i), second).catch(() => {});
  });

  await run(problems, 'very long page', async () => {
    await fresh();
    const started = Date.now();
    const id = await go('/long');
    const loaded = Date.now() - started;
    const t0 = Date.now();
    assert.deepEqual(await toggle(), { state: 'entered' });
    const page = await readerPage();
    await until(async () => page.evaluate(() => document.querySelectorAll('.reader-body p').length > 2000), 'thousands of paragraphs drawn', 10000);
    const took = Date.now() - t0;
    assert.ok(took < 5000, `entering a 2.4 MB page took ${took} ms (load ${loaded} ms)`);
    const shape = await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); return { paragraphs: document.querySelectorAll('.reader-body p').length, max: document.documentElement.scrollHeight, y: scrollY, last: document.querySelector('.reader-body p:last-child')?.textContent.slice(0, 12) }; });
    assert.ok(shape.y > 100000, `scrolls to the end: ${JSON.stringify(shape)}`);
    const scrolled = Date.now();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.ok(Date.now() - scrolled < 2000, 'the page stays responsive after scrolling to the end');
    await page.evaluate(() => { window.scrollTo(0, 0); });
    const left = Date.now();
    await page.keyboard.press('Escape');
    await until(async () => !(await active()).reader, 'Escape leaves a long article');
    assert.ok(Date.now() - left < 4000, `leaving took ${Date.now() - left} ms`);
    assert.equal(await invoke('test_reader_has', { id }), true);
  });

  assert.deepEqual(errors, [], 'page errors');
  assert.deepEqual(problems, []);
});

test('hostile and borderline pages: markup in titles, base href, script links, frames, RTL and CJK text, huge titles and words, changing pages, races', { timeout: 240000 }, async () => {
  const problems = [];
  const view = async (id) => (await readerPage()).evaluate(() => window.guppyInternal.reader.get());

  await run(problems, 'title with markup', async () => {
    await fresh();
    const { page } = await enter('/title-html');
    await sleep(400);
    const r = await page.evaluate(() => ({ h1: document.querySelector('article h1').innerHTML, h1Text: document.querySelector('article h1').textContent, imgs: document.querySelectorAll('article h1 img, article h1 b, article h1 i').length, title: document.title, pwn: window.__pwn ?? null }));
    assert.equal(r.pwn, null, 'nothing ran');
    assert.equal(r.imgs, 0, `the title is text, not markup: ${r.h1}`);
    assert.ok(!r.title.includes('\n') && r.title.length <= 200, 'document title');
    await leave(page);
  });

  await run(problems, 'base href', async () => {
    await fresh();
    const { page } = await enter('/base');
    const r = await page.evaluate(() => ({ href: document.querySelector('.reader-body a')?.href, src: document.querySelector('.reader-body img')?.src, base: document.baseURI }));
    assert.equal(r.href, `${base}/sub/rel.html`, 'relative link resolved like the page does');
    assert.equal(r.src, `${base}/sub/pic.svg`, 'relative image resolved like the page does');
    assert.ok(r.base.startsWith('http://guppy.localhost/'), `the reading page keeps its own base: ${r.base}`);
    await leave(page);
    assert.equal((await active()).url, `${base}/base`, 'leaves to the page address, not to the base');
  });

  await run(problems, 'script links', async () => {
    await fresh();
    const { page } = await enter('/jslinks');
    const m = await metrics(page);
    assert.deepEqual(m.unsafe, [], 'only http(s) and mailto links remain');
    assert.equal(m.pwn, null);
    for (let i = 0; i < 9; i++) assert.ok(m.text.includes(`JS-LINK-${i}`), `the text of link ${i} is kept`);
    const before = await active();
    await page.evaluate(() => document.querySelectorAll('.reader-body a').forEach((a) => { if (!a.href.endsWith('/no-h1.html')) a.click(); }));
    await sleep(800);
    const after = await active();
    assert.deepEqual([after.url, after.reader], [before.url, before.reader], 'no unsafe link navigates');
    assert.equal(await page.evaluate(() => window.__pwn ?? null), null);
    await page.evaluate(() => document.querySelector('.reader-body a[href$="/no-h1.html"]').click());
    await until(async () => (await active()).url === base + '/no-h1.html', 'the safe link works');
  });

  await run(problems, 'frames', async () => {
    await fresh();
    const before = await labels();
    const { page } = await enter('/frames');
    const m = await metrics(page);
    assert.ok(!/NOISE-/.test(m.text), 'frame content is not in the article');
    assert.equal(await page.evaluate(() => document.querySelectorAll('iframe, object, embed').length), 0);
    assert.deepEqual(await labels(), before);
    await leave(page);
  });

  await run(problems, 'RTL text', async () => {
    await fresh();
    const { page } = await enter('/rtl');
    const r = await page.evaluate(() => {
      const p = document.querySelector('.reader-body p');
      const art = document.querySelector('article').getBoundingClientRect();
      const box = p.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(p);
      const lines = range.getClientRects();
      const textRight = Math.max(...[...lines].map((l) => l.right));
      return { dir: getComputedStyle(p).direction, align: getComputedStyle(p).textAlign, lang: document.querySelector('article').lang, right: textRight, boxRight: box.right, boxLeft: box.left, lineLeft: Math.min(...[...lines].map((l) => l.left)), artRight: art.right };
    });
    await g.screenshot('review-rtl', page).catch(() => {});
    assert.equal(r.lang, 'ar');
    assert.equal(r.dir, 'rtl', `an RTL page keeps its direction: ${JSON.stringify(r)}`);
    await leave(page);
  });

  await run(problems, 'CJK text', async () => {
    await fresh();
    const { page } = await enter('/cjk');
    const m = await metrics(page);
    assert.ok(m.text.includes('JA-ONE') && m.text.includes('JA-TWO'), `CJK article: ${JSON.stringify(m.text.slice(0, 200))}`);
    assert.ok(m.scroll <= m.client);
    await leave(page);
  });

  await run(problems, 'invalid language attribute', async () => {
    await fresh();
    const { page } = await enter('/badlang');
    const r = await page.evaluate(() => ({ lang: document.querySelector('article').lang, imgs: document.querySelectorAll('img').length, pwn: window.__pwn ?? null }));
    assert.equal(r.pwn, null);
    assert.equal(r.imgs, 0);
    await leave(page);
  });

  await run(problems, 'huge titles', async () => {
    await fresh();
    for (const route of ['/huge-title', '/huge-word-title']) {
      const { page } = await enter(route);
      const m = await metrics(page);
      assert.ok(m.title.length <= 200, `${route}: document title ${m.title.length}`);
      assert.ok(m.h1.length <= 200, `${route}: the shown title is ${m.h1.length} characters`);
      assert.ok(m.scroll <= m.client, `${route}: sideways scroll`);
      await g.screenshot(`review-${route.slice(1)}`, page).catch(() => {});
      await leave(page);
    }
  });

  await run(problems, 'text without spaces', async () => {
    await fresh();
    const { page } = await enter('/nospace');
    const m = await metrics(page);
    assert.ok(m.text.includes('NOSPACE-ONE'));
    assert.ok(m.scroll <= m.client, `sideways scroll ${m.scroll} > ${m.client}`);
    assert.deepEqual(m.outside, []);
    await leave(page);
  });

  await run(problems, 'page that changes after entry', async () => {
    await fresh();
    const { page } = await enter('/mutating');
    await sleep(2600);
    const text = await page.evaluate(() => document.getElementById('reader').textContent);
    assert.ok(text.includes('BODY-ONE') && !text.includes('CHANGED-LATER'), 'the reading view is a snapshot');
    await leave(page);
    assert.equal((await active()).url, base + '/mutating');
    const state = await toggle();
    assert.equal(state.state, 'entered', 'a changed page can be read again');
    await readerPage();
    await recover();
  });

  await run(problems, 'entering while the page loads', async () => {
    await fresh();
    const id = (await active()).id;
    await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + '/late']);
    await until(async () => { const t = await active(); return t.url === base + '/late' && t.loading; }, 'loading');
    assert.deepEqual(await toggle(), { state: 'unavailable' });
    assert.equal((await active()).reader, false);
    await until(async () => { const t = await active(); return !t.loading && t.title === 'Late page'; }, 'loaded', 15000);
    assert.deepEqual(await toggle(), { state: 'entered' });
    const page = await readerPage();
    assert.ok((await metrics(page)).text.includes('LATE-END'), 'the whole page is read');
    await leave(page);
  });

  await run(problems, 'page that navigates during the extraction', async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      await fresh();
      const id = (await active()).id;
      await g.ui.evaluate(([i, u]) => window.guppy.tabs.navigate(i, u), [id, base + '/redirecting']);
      const deadline = Date.now() + 5000;
      let entered = false;
      while (Date.now() < deadline && !entered) {
        const t = await active();
        if (!t.loading && t.url.includes('/redirecting')) entered = (await toggle()).state === 'entered';
        else await sleep(20);
      }
      await sleep(1500);
      const t = await active();
      if (t.reader) {
        const v = await view(id);
        if (v.status === 'ok' && v.article.url.endsWith('/redirecting') && v.article.html.includes('Only a second level')) throw new Error(`attempt ${attempt}: the article of the page we left is stored under the old address ${v.article.url}`);
        if (v.status === 'ok' && !t.url.endsWith(v.article.url.slice(base.length))) throw new Error(`attempt ${attempt}: address bar ${t.url} but article of ${v.article.url}`);
      }
      await recover();
    }
  });

  await run(problems, 'very quick double opening', async () => {
    const id = await fresh();
    await go('/docs-code.html');
    const before = await labels();
    for (let attempt = 0; attempt < 5; attempt++) {
      const results = await Promise.all(Array.from({ length: 1 + (attempt % 3) + 1 }, () => toggle().catch((e) => ({ error: String(e) }))));
      assert.ok(results.every((r) => !r.error), `toggle failed ${JSON.stringify(results)}`);
      await sleep(1500);
      const t = await active();
      const state = (await invoke('test_state')).webviews.find((w) => w.label === 'tab-' + id);
      assert.equal(/reader/.test(state.url), t.reader, `flag ${t.reader} and webview ${state.url} disagree after ${JSON.stringify(results)}`);
      assert.deepEqual(await labels(), before, 'webviews');
      if (t.reader) {
        const v = await view(id);
        assert.equal(v.status, 'ok', 'a reading tab has its article');
        await leave(await readerPage());
      }
      assert.equal((await active()).url, base + '/docs-code.html');
    }
    await toggle();
    await g.ui.evaluate(() => window.guppy.reader.toggle());
    await press('ctrl+alt+r');
    await sleep(1500);
    await recover();
    await until(async () => !(await active()).reader, 'ends outside the reading view');
  });

  await run(problems, 'a block larger than the limit', async () => {
    await fresh();
    await go('/giant-block');
    const started = Date.now();
    const result = await toggle();
    assert.ok(Date.now() - started < 10000, 'answers within 10 s');
    assert.ok(['entered', 'unavailable'].includes(result.state));
    if (result.state === 'entered') {
      const page = await readerPage();
      const m = await metrics(page);
      assert.ok(m.text.includes('GIANT-ONE') || (await page.evaluate(() => document.querySelector('.reader-state'))), 'the article or the empty view is drawn');
      await leave(page);
    } else {
      assert.equal((await active()).reader, false);
    }
  });

  await run(problems, 'scroll position kept on leaving', async () => {
    await fresh();
    const id = await go('/scrolled');
    const web = g.pages().find((p) => p.url() === base + '/scrolled');
    await web.evaluate(() => window.scrollTo(0, 4000));
    await sleep(300);
    assert.deepEqual(await toggle(), { state: 'entered' });
    const page = await readerPage();
    await leave(page);
    await until(async () => { const w = g.pages().find((p) => p.url() === base + '/scrolled'); return w && (await w.evaluate(() => scrollY)) > 3000; }, 'the page is still where it was').catch(() => problems.push('scroll position of the page is lost after leaving the reading view'));
    assert.ok(id);
  });

  assert.deepEqual(errors, [], 'page errors');
  assert.deepEqual(problems, []);
});
