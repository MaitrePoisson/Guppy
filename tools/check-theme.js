// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const TOKENS = 'src/theme/tokens.css';
const ROOT_FILES = ['index.html', 'styles.css'];
function listProductFiles(dir = 'src') {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    return entry.isDirectory() ? listProductFiles(rel) : /\.(css|html)$/.test(entry.name) ? [rel] : [];
  });
}
const MIGRATED = [...ROOT_FILES, ...listProductFiles()].sort();

const PAIRS = [
  ['text', 'bg', 4.5], ['text', 'surface', 4.5], ['text', 'raised', 4.5],
  ['text-2', 'bg', 4.5], ['text-2', 'surface', 4.5], ['text-2', 'raised', 4.5],
  ['accent', 'bg', 4.5], ['accent', 'surface', 4.5], ['accent', 'raised', 4.5],
  ['on-accent', 'accent', 4.5], ['on-danger', 'danger-bg', 4.5],
  ['danger', 'bg', 4.5], ['danger', 'surface', 4.5], ['danger', 'raised', 4.5],
  ['success', 'bg', 4.5], ['success', 'surface', 4.5], ['success', 'raised', 4.5],
  ['border-strong', 'bg', 3], ['border-strong', 'surface', 3], ['border-strong', 'raised', 3],
  ['accent', 'bg', 3, 'focus ring'],
  ['clip-toast-text', 'clip-toast-bg', 4.5], ['clip-text', 'clip-bg', 4.5], ['clip-border', 'clip-bg', 3, 'clip panel border'], ['split-bar', 'bg', 3, 'split bar'], ['split-bar-hover', 'bg', 3, 'split bar'], ['split-active', 'bg', 3, 'split strip'], ['split-idle', 'bg', 3, 'split strip'],
  ['text', 'private-bg', 4.5], ['text-2', 'private-bg', 4.5], ['accent', 'private-bg', 4.5], ['danger', 'private-bg', 4.5],
  ['ink', 'bg', 3, 'sticker border'], ['ink', 'surface', 3, 'sticker border'], ['ink', 'raised', 3, 'sticker border'],
  ['coral', 'bg', 3, 'tab marker'], ['coral', 'surface', 3, 'tab marker'], ['coral', 'raised', 3, 'tab marker'], ['on-sun', 'sun', 4.5],
  ['on-private', 'private-badge', 4.5], ['border-strong', 'private-bg', 3], ['accent', 'private-bg', 3, 'focus ring'],
];
const LAYERS = ['hover', 'pressed', 'selected'];
const SURFACES = ['bg', 'surface', 'raised', 'private-bg'];

const READER_COLORS = ['bg', 'text', 'text-2', 'link', 'link-visited', 'border', 'quote-bar', 'code-bg', 'focus'];
const READER_PAIRS = [
  ['reader-text', 'reader-bg', 4.5, 7], ['reader-text-2', 'reader-bg', 4.5, 7], ['reader-link', 'reader-bg', 4.5, 7], ['reader-link-visited', 'reader-bg', 4.5, 7],
  ['reader-text', 'reader-code-bg', 4.5, 7], ['reader-link', 'reader-code-bg', 4.5, 7],
  ['reader-focus', 'reader-bg', 3, 3], ['reader-border', 'reader-bg', 3, 3], ['reader-quote-bar', 'reader-bg', 3, 3],
];
const HIGH_BLOCK = /:root\[data-reader-contrast="high"\]\s*\{([^}]*)\}/;
const DARK_HIGH_BLOCK = /:root\[data-theme="dark"\]\[data-reader-contrast="high"\]\s*\{([^}]*)\}/;
const LIGHT_BLOCK = /:root\s*\{([^}]*)\}/;
const DARK_BLOCK = /:root\[data-theme="dark"\]\s*\{([^}]*)\}/;

function parseBlock(block) {
  const tokens = {};
  for (const match of (block || '').matchAll(/--gp-([a-z0-9-]+)\s*:\s*([^;]+);/g)) tokens[match[1]] = match[2].trim();
  return tokens;
}

function parseTokens(css, theme = 'light') {
  const light = parseBlock((LIGHT_BLOCK.exec(css) || [])[1]);
  return theme === 'dark' ? { ...light, ...parseBlock((DARK_BLOCK.exec(css) || [])[1]) } : light;
}

function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return { r: parseInt(hex[1].slice(0, 2), 16), g: parseInt(hex[1].slice(2, 4), 16), b: parseInt(hex[1].slice(4), 16), a: 1 };
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value);
  if (rgba) return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
  throw new Error(`unsupported color: ${value}`);
}

function over(top, bottom) {
  const mix = (a, b) => Math.round(a * top.a + b * (1 - top.a));
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

function luminance({ r, g, b }) {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(foreground, background) {
  const [a, b] = [luminance(foreground), luminance(background)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

const SCALES_MAX_OPACITY = 0.08;
const SCALED = ['text', 'text-2', 'accent'];
const SCALED_COMPONENTS = ['border-strong', 'ink', 'coral'];

function scalesInk(tokens) {
  if ((tokens.scales || '').trim() === 'none') return { r: 0, g: 0, b: 0, a: 0 };
  const svg = decodeURIComponent(tokens.scales || '');
  const stroke = /stroke='#([0-9a-f]{6})'/i.exec(svg);
  const opacity = /stroke-opacity='([\d.]+)'/.exec(svg);
  if (!stroke || !opacity) throw new Error('--gp-scales needs a stroke color and a stroke-opacity');
  if (+opacity[1] >= SCALES_MAX_OPACITY) throw new Error(`--gp-scales opacity ${opacity[1]} must stay under ${SCALES_MAX_OPACITY}`);
  return { ...parseColor(`#${stroke[1]}`), a: +opacity[1] };
}

function themeErrors(tokens) {
  const color = (name) => {
    if (!(name in tokens)) throw new Error(`token --gp-${name} missing`);
    return parseColor(tokens[name]);
  };
  const errors = [];
  const check = (label, foreground, background, minimum) => {
    const ratio = contrast(over(foreground, background), background);
    if (ratio < minimum) errors.push(`${label}: ${ratio.toFixed(2)} < ${minimum}`);
  };
  try {
    const ink = scalesInk(tokens);
    for (const surface of ['bg', 'surface', 'raised']) {
      const worst = over(ink, color(surface));
      for (const name of SCALED) check(`--gp-${name} on --gp-${surface} under --gp-scales`, color(name), worst, 4.5);
      for (const name of SCALED_COMPONENTS) check(`--gp-${name} on --gp-${surface} under --gp-scales`, color(name), worst, 3);
    }
    for (const [fg, bg, minimum, note] of PAIRS) check(`--gp-${fg} on --gp-${bg}${note ? ` (${note})` : ''}`, color(fg), color(bg), minimum);
    for (const surface of SURFACES) {
      for (const layer of LAYERS) {
        const under = over(color(layer), color(surface));
        for (const text of ['text', 'text-2', 'accent']) check(`--gp-${text} on --gp-${layer} over --gp-${surface}`, color(text), under, 4.5);
      }
    }
  } catch (error) {
    errors.push(error.message);
  }
  return errors;
}

function resolved(tokens, name, seen = []) {
  const value = tokens[name];
  const ref = /^var\(--gp-([a-z0-9-]+)\)$/.exec(value || '');
  if (!ref) return value;
  if (seen.includes(ref[1])) throw new Error(`token --gp-${name} refers to itself`);
  return resolved(tokens, ref[1], [...seen, name]);
}

function readerErrors(css) {
  const errors = [];
  const high = parseBlock((HIGH_BLOCK.exec(css) || [])[1]);
  const darkHigh = parseBlock((DARK_HIGH_BLOCK.exec(css) || [])[1]);
  for (const [label, block] of [['light', high], ['dark', darkHigh]]) {
    for (const name of READER_COLORS) if (!(`reader-${name}` in block)) errors.push(`reader ${label} high: --gp-reader-${name} is not defined`);
  }
  for (const theme of ['light', 'dark']) {
    for (const contrastSet of ['normal', 'high']) {
      const merged = { ...parseTokens(css, theme), ...(contrastSet === 'high' ? { ...high, ...(theme === 'dark' ? darkHigh : {}) } : {}) };
      const label = `reader ${theme} ${contrastSet}`;
      try {
        for (const [fg, bg, normal, strict] of READER_PAIRS) {
          const minimum = contrastSet === 'high' ? strict : normal;
          const ratio = contrast(parseColor(resolved(merged, fg)), parseColor(resolved(merged, bg)));
          if (ratio < minimum) errors.push(`${label}: --gp-${fg} on --gp-${bg}: ${ratio.toFixed(2)} < ${minimum}`);
        }
      } catch (error) {
        errors.push(`${label}: ${error.message}`);
      }
    }
  }
  return errors;
}

function contrastErrors(css) {
  const errors = [...themeErrors(parseTokens(css)), ...readerErrors(css)];
  const light = parseTokens(css);
  const dark = parseBlock((DARK_BLOCK.exec(css) || [])[1]);
  for (const name of Object.keys(light)) {
    const isColor = /^(#|rgba?\()/i.test(light[name]) || name.startsWith('shadow-') || name === 'scales';
    if (isColor && !(name in dark)) errors.push(`dark: --gp-${name} is not redefined`);
  }
  errors.push(...themeErrors(parseTokens(css, 'dark')).map((e) => `dark: ${e}`));
  return errors;
}

const FONT_FACE = /@font-face\s*\{[^{}]*\}/g;
const KEYFRAMES = /@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g;

function declarations(css) {
  const blocks = [];
  let rest = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(FONT_FACE, '');
  for (const frames of rest.match(KEYFRAMES) || []) if (COLOR.test(frames)) blocks.push(`color: ${frames.match(COLOR)[0]}`);
  rest = rest.replace(KEYFRAMES, '');
  const inner = /\{([^{}]*)\}/;
  for (let match = inner.exec(rest); match; match = inner.exec(rest)) {
    blocks.push(match[1]);
    rest = rest.slice(0, match.index) + rest.slice(match.index + match[0].length);
  }
  return blocks.flatMap((block) => block.split(';')).map((d) => d.trim()).filter(Boolean);
}

const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklch|oklab)\(/i;
const SIZE = /(?<![\w.-])(?:[1-9]\d*|0?\.\d+)(?:px|%)/;

function rawCssValues(css) {
  const found = [];
  for (const declaration of declarations(css)) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const raw = declaration.slice(colon + 1);
    const value = raw.replace(/var\([^)]*\)/g, 'var');
    if (property.startsWith('--')) continue;
    if (/var\(\s*--(?!gp-)/.test(raw)) found.push(`old variable in "${declaration}"`);
    if (COLOR.test(value)) found.push(`color in "${declaration}"`);
    else if (/radius/.test(property) && SIZE.test(value)) found.push(`radius in "${declaration}"`);
    else if (property === 'box-shadow' && !/^(none|var|inherit)$/.test(value.trim())) found.push(`shadow in "${declaration}"`);
  }
  return found;
}

function rawHtmlValues(html) {
  const found = [];
  for (const match of html.matchAll(/\b(?:fill|stroke|stop-color|flood-color)="([^"]*)"/g)) if (COLOR.test(match[1])) found.push(`color in ${match[0]}`);
  for (const match of html.matchAll(/\bstyle="([^"]*)"/g)) found.push(...rawCssValues(`x{${match[1]}}`));
  for (const match of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) found.push(...rawCssValues(match[1]));
  return found;
}

function rawValues(file, text) {
  return (file.endsWith('.css') ? rawCssValues(text) : rawHtmlValues(text)).map((entry) => `${file}: ${entry}`);
}

function run(files = MIGRATED) {
  const errors = contrastErrors(fs.readFileSync(path.join(root, TOKENS), 'utf8'));
  for (const file of files) errors.push(...rawValues(file, fs.readFileSync(path.join(root, file), 'utf8')));
  return errors;
}

if (require.main === module) {
  const errors = run();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exit(1);
  }
  console.log(`theme ok: ${Object.keys(parseTokens(fs.readFileSync(path.join(root, TOKENS), 'utf8'))).length} tokens, ${MIGRATED.length} migrated files`);
}
module.exports = { MIGRATED, ROOT_FILES, contrast, contrastErrors, parseColor, parseTokens, rawValues, run };
