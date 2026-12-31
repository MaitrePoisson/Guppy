// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { contrast, contrastErrors, parseColor, parseTokens, rawValues } = require('../../tools/check-theme');

const root = path.join(__dirname, '..', '..');
const tokens = fs.readFileSync(path.join(root, 'src/theme/tokens.css'), 'utf8');

test('black on white is 21:1', () => {
  assert.equal(Math.round(contrast(parseColor('#000000'), parseColor('#ffffff'))), 21);
});

test('the shipped tokens pass every contrast pair', () => {
  assert.deepEqual(contrastErrors(tokens), []);
});

test('a weak secondary text color is reported with its pair', () => {
  const weak = tokens.replace(/--gp-text-2:\s*#[0-9a-f]{6}/i, '--gp-text-2: #b0b8c4');
  assert.ok(contrastErrors(weak).some((e) => e.startsWith('--gp-text-2 on --gp-bg')));
});

test('the dark theme redefines every color token and the light root matches the native background', () => {
  const light = parseTokens(tokens);
  const dark = parseTokens(tokens, 'dark');
  const colors = Object.keys(light).filter((n) => /^(#|rgba?\()/.test(light[n]) || n.startsWith('shadow-'));
  const block = /:root\[data-theme="dark"\]\s*\{([^}]*)\}/.exec(tokens)[1];
  for (const name of colors) assert.ok(block.includes(`--gp-${name}:`), name);
  assert.ok(/color-scheme:\s*dark/.test(block));
  assert.ok(/color-scheme:\s*light/.test(/:root\s*\{([^}]*)\}/.exec(tokens)[1]));
  assert.notEqual(light.bg, dark.bg);
  const native = /LIGHT_BG: Color = Color\((\d+), (\d+), (\d+)/.exec(fs.readFileSync(path.join(root, 'src-tauri/src/theme.rs'), 'utf8'));
  const { r, g, b } = parseColor(light.bg);
  assert.deepEqual([r, g, b], native.slice(1).map(Number));
  assert.equal(light.bg, '#fbf6ec');
  assert.equal(dark.bg, '#0f1b2d');
  const nativeDark = /DARK_BG: Color = Color\((\d+), (\d+), (\d+)/.exec(fs.readFileSync(path.join(root, 'src-tauri/src/theme.rs'), 'utf8'));
  const darkColor = parseColor(dark.bg);
  assert.deepEqual([darkColor.r, darkColor.g, darkColor.b], nativeDark.slice(1).map(Number));
});

test('a weak dark color or a forgotten dark token is reported', () => {
  assert.ok(contrastErrors(tokens.replace(/--gp-text-2:\s*#b4c0d2/i, '--gp-text-2: #4a5160')).some((e) => e.startsWith('dark: --gp-text-2 on --gp-bg')));
  assert.ok(contrastErrors(tokens.replace(/\n  --gp-success: #86efac;/, '')).some((e) => e === 'dark: --gp-success is not redefined'));
});

test('the surfaces carry no scale pattern, and one put back stays under 8 %', () => {
  for (const theme of ['light', 'dark']) assert.strictEqual(parseTokens(tokens, theme).scales, 'none');
  const loud = tokens.replace(/--gp-scales: none;/g, `--gp-scales: url("data:image/svg+xml,%3Cpath stroke='%2308605a' stroke-opacity='0.12'/%3E");`);
  assert.deepEqual(contrastErrors(loud).filter((e) => /scales/.test(e)).slice(0, 1), ['--gp-scales opacity 0.12 must stay under 0.08']);
  assert.ok(contrastErrors(tokens.replace(/\n  --gp-scales: [^\n]*/, '\n')).some((e) => /^dark: --gp-scales is not redefined|scales/.test(e)));
});

test('the Lagon shapes exist: fin radius, sticker shadow and the sun and coral accents', () => {
  const light = parseTokens(tokens);
  assert.match(light['radius-fin'], /^\d+px \d+px \d+px \d+px$/);
  assert.match(light['shadow-sticker'], /^2px 2px 0 var\(--gp-ink\)$/);
  assert.notEqual(light.coral, parseTokens(tokens, 'dark').coral);
  assert.ok(contrastErrors(tokens.replace('--gp-coral: #d9482b', '--gp-coral: #f0b0a0')).some((e) => e.startsWith('--gp-coral on --gp-bg')));
});

test('font-face blocks are exempt and keyframes may not hold a raw color', () => {
  assert.deepEqual(rawValues('a.css', "@font-face { font-family: X; src: url(x.woff2); unicode-range: U+0000-00FF; }"), []);
  assert.deepEqual(rawValues('a.css', '@keyframes pop { from { opacity: 0; transform: scale(0.9); } to { opacity: 1; } }'), []);
  assert.equal(rawValues('a.css', '@keyframes pop { from { color: #fff; } to { color: var(--gp-text); } }').length, 1);
});

test('a missing token is reported', () => {
  assert.ok(contrastErrors(tokens.replace('--gp-accent:', '--gp-other:')).length > 0);
});

test('every token the pairs use exists and the scales are complete', () => {
  const names = Object.keys(parseTokens(tokens));
  for (const name of ['bg', 'surface', 'raised', 'text', 'text-2', 'accent', 'danger-bg', 'hover', 'pressed', 'selected', 'radius-sm', 'radius-md', 'radius-pill', 'shadow-raised', 'shadow-float', 'duration', 'space-1', 'space-7', 'text-xs', 'text-2xl']) {
    assert.ok(names.includes(name), name);
  }
});

test('raw colors, radii and shadows are refused outside tokens', () => {
  assert.equal(rawValues('a.css', '.x { color: #fff; }').length, 1);
  assert.equal(rawValues('a.css', '@media (max-width: 600px) { .x { background: rgba(0, 0, 0, 0.5); } }').length, 1);
  assert.equal(rawValues('a.css', '.x { border-radius: 8px; }').length, 1);
  assert.equal(rawValues('a.css', '.x { box-shadow: 0 1px 2px black; }').length, 1);
  assert.equal(rawValues('a.html', '<svg><path fill="#fff"/></svg>').length, 1);
  assert.equal(rawValues('a.html', '<svg><path fill="currentColor"/></svg>').length, 0);
});

test('tokens and ids that look like colors are accepted', () => {
  const css = '#add .x { color: var(--gp-text); border-radius: var(--gp-radius-md); box-shadow: var(--gp-shadow-raised); width: 50px; padding: 0; }';
  assert.deepEqual(rawValues('a.css', css), []);
});

const components = fs.readFileSync(path.join(root, 'src/theme/components.css'), 'utf8');
const rules = [...components.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
const has = (pattern) => rules.some((rule) => pattern.test(rule.selector));

test('every button variant defines normal, hover, focus, active and disabled', () => {
  for (const name of ['btn', 'btn-primary', 'btn-secondary', 'btn-danger', 'btn-ghost', 'btn-icon']) {
    assert.ok(has(new RegExp(`^\\.${name}$|^\\.${name},|, \\.${name}[,\\s]|, \\.${name}$`)), `${name} normal`);
    assert.ok(has(new RegExp(`\\.${name}:hover`)), `${name} hover`);
    assert.ok(has(new RegExp(`\\.${name}:active`)), `${name} active`);
  }
  assert.ok(rules.some((rule) => /^:focus-visible$/.test(rule.selector) && /--gp-accent/.test(rule.body) && /--gp-focus-width/.test(rule.body)), 'unique focus ring');
  assert.ok(rules.some((rule) => /^:disabled/.test(rule.selector) && /--gp-disabled-opacity/.test(rule.body)), 'disabled');
  for (const name of ['btn', 'btn-primary', 'btn-secondary', 'btn-danger', 'btn-ghost', 'btn-icon']) assert.ok(rules.some((rule) => rule.selector.includes(`.${name}:disabled`) && /cursor: default/.test(rule.body)), `${name} disabled cursor`);
});

test('the shared components use only tokens and cover motion and forced colors', () => {
  assert.deepEqual(rawValues('components.css', components), []);
  assert.match(components, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition: none/);
  assert.match(components, /@media \(forced-colors: active\)[\s\S]*ButtonText[\s\S]*:focus-visible/);
  for (const name of ['card', 'list-row', 'table', 'badge', 'dialog', 'status', 'sr-only', 'field', 'check']) assert.ok(has(new RegExp(`\\.${name}\\b`)), name);
  assert.ok(!components.includes('THEME.md'));
});

test('old variable names are reported and the three pages link the shared sheets in order', () => {
  assert.equal(rawValues('x.css', 'a { color: var(--text); }').length, 1);
  assert.deepEqual(rawValues('x.css', 'a { color: var(--gp-text); }'), []);
  for (const page of ['home', 'welcome', 'private', 'error']) {
    const html = fs.readFileSync(path.join(root, `src/internal/${page}.html`), 'utf8');
    assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]), ['tokens.css', 'fonts.css', 'components.css', 'motion.css', 'internal.css', `${page}.css`], page);
    assert.deepEqual(rawValues(`${page}.html`, html), []);
  }
  assert.deepEqual([...fs.readFileSync(path.join(root, 'src/internal/settings.html'), 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]), ['tokens.css', 'fonts.css', 'components.css', 'motion.css', 'internal.css', 'settings.css']);
  for (const [page, sheet] of [['bookmarks', 'bookmarks'], ['history', 'bookmarks'], ['downloads', 'downloads']]) {
    const html = fs.readFileSync(path.join(root, `src/internal/${page}.html`), 'utf8');
    assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]), ['tokens.css', 'fonts.css', 'components.css', 'motion.css', 'internal.css', `${sheet}.css`], page);
    assert.deepEqual(rawValues(`${page}.html`, html), []);
  }
  assert.ok(!fs.existsSync(path.join(root, 'src/internal/legacy.css')));
  for (const [page, sheet] of [['auth', 'auth'], ['find', 'find'], ['permission', 'auth']]) {
    const html = fs.readFileSync(path.join(root, `src/${page}/${page}.html`), 'utf8');
    const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(links, ['../theme/tokens.css', '../theme/fonts.css', '../theme/components.css', '../theme/motion.css', `${page === 'permission' ? '../auth/' : ''}${sheet}.css`], page);
    assert.deepEqual(rawValues(`${page}.html`, html), []);
  }
  assert.match(components, /\.btn-icon\[aria-pressed="true"\][^}]*--gp-selected/);
});

test('motion.css animates transform and opacity only, within 200 ms, and is cut by reduced motion', () => {
  const css = fs.readFileSync(path.join(root, 'src/theme/motion.css'), 'utf8');
  assert.deepEqual(rawValues('motion.css', css), []);
  const duration = parseTokens(tokens)['duration-enter'];
  assert.ok(parseFloat(duration) <= 200 && /ms$/.test(duration), duration);
  for (const frames of css.match(/@keyframes[^\n]*/g)) assert.ok(!/(?:left|top|width|height|margin|color|background)\s*:/.test(frames), frames);
  assert.ok(!/infinite|style=/.test(css));
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation-duration: 0\.01ms !important[\s\S]*transition-duration: 0\.01ms !important/);
});

test('docs/THEME.md lists every token and every component', () => {
  const doc = fs.readFileSync(path.join(root, 'docs/THEME.md'), 'utf8');
  const components = fs.readFileSync(path.join(root, 'src/theme/components.css'), 'utf8');
  const missing = Object.keys(parseTokens(tokens)).filter((name) => !doc.includes(`\`--gp-${name}\``));
  const classes = new Set(components.replace(/@media \(forced-colors[\s\S]*$/, '').match(/\.[a-z][a-z0-9-]*/g));
  for (const selector of classes) if (!doc.includes(`\`${selector}\``)) missing.push(selector);
  assert.deepEqual(missing, []);
});

test('the reading set passes in dark, light, normal and high contrast, and a weak or missing value is reported', () => {
  assert.deepEqual(contrastErrors(tokens), []);
  assert.ok(contrastErrors(tokens.replace('--gp-reader-link: #8ecbff', '--gp-reader-link: #3a6a99')).some((e) => e.startsWith('reader dark high: --gp-reader-link on --gp-reader-bg')));
  assert.ok(contrastErrors(tokens.replace('--gp-reader-text-2: #1a1a1a', '--gp-reader-text-2: #777777')).some((e) => e.startsWith('reader light high: --gp-reader-text-2')));
  assert.ok(contrastErrors(tokens.replace('--gp-reader-focus: #ffd60a;', '')).includes('reader dark high: --gp-reader-focus is not defined'));
  assert.ok(contrastErrors(tokens.replace('--gp-reader-link: var(--gp-accent)', '--gp-reader-link: var(--gp-reader-link)')).some((e) => /refers to itself/.test(e)));
});

test('the normal reading set only references existing tokens, so it follows the theme', () => {
  const dark = parseTokens(tokens);
  for (const name of ['bg', 'text', 'text-2', 'link', 'link-visited', 'border', 'quote-bar', 'code-bg', 'focus']) assert.match(dark[`reader-${name}`], /^var\(--gp-[a-z0-9-]+\)$/, name);
});

test('fonts: three latin woff2 files under 250 KB with their OFL licences, flat url() in fonts.css, system-ui fallback in the stacks', () => {
  const dir = path.join(root, 'src/theme/fonts');
  const names = ['fraunces.woff2', 'figtree.woff2', 'sora.woff2'];
  const sizes = names.map((n) => fs.statSync(path.join(dir, n)).size);
  assert.ok(sizes.every((s) => s > 5000) && sizes[0] + sizes[1] <= 250 * 1024, sizes.join(','));
  for (const n of names) assert.equal(fs.readFileSync(path.join(dir, n)).subarray(0, 4).toString(), 'wOF2');
  for (const n of ['LICENSE-Fraunces.txt', 'LICENSE-Figtree.txt', 'LICENSE-Sora.txt']) assert.match(fs.readFileSync(path.join(dir, n), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/i);
  const css = fs.readFileSync(path.join(root, 'src/theme/fonts.css'), 'utf8');
  assert.deepEqual([...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]), names);
  assert.equal((css.match(/font-display: swap/g) || []).length, 3);
  assert.match(tokens, /--gp-font: "Figtree", system-ui/);
  assert.match(tokens, /--gp-font-display: "Fraunces", Georgia/);
});

test('icons: 45 symbols on a 24 grid, 1.75 stroke, round ends, currentColor only, no raw colour', () => {
  const svg = fs.readFileSync(path.join(root, 'src/theme/icons.svg'), 'utf8');
  const symbols = [...svg.matchAll(/<symbol id="(i-[a-z]+)"([^>]*)>(.*?)<\/symbol>/g)];
  assert.deepEqual(symbols.map((m) => m[1]), ['back', 'forward', 'reload', 'home', 'star', 'menu', 'close', 'minimize', 'maximize', 'restore', 'plus', 'search', 'download', 'history', 'settings', 'clips', 'reading', 'split', 'lock', 'shield', 'up', 'down', 'right', 'folder', 'edit', 'moveto', 'starfill', 'sound', 'muted', 'pip', 'about', 'qr', 'window', 'private', 'bookmarksbar', 'zoomin', 'zoomout', 'zoomreset', 'fullscreen', 'devtools', 'inspector', 'dock', 'warn', 'error', 'log'].map((n) => `i-${n}`));
  for (const [, id, attrs, body] of symbols) {
    assert.match(attrs, /viewBox="0 0 24 24"/, id);
    assert.match(attrs, id === 'i-starfill' ? /fill="currentColor" stroke="currentColor" stroke-width="1\.75" stroke-linecap="round" stroke-linejoin="round"/ : /fill="none" stroke="currentColor" stroke-width="1\.75" stroke-linecap="round" stroke-linejoin="round"/, id);
    assert.equal(/#[0-9a-f]{3,8}|rgb|fill=|stroke=/i.test(body), false, id);
  }
  assert.equal(/<(script|style|image|foreignObject)|\son[a-z]+=|href=/i.test(svg), false);
  assert.match(fs.readFileSync(path.join(root, 'docs/CREDITS.md'), 'utf8'), /icons\.svg/);
});
