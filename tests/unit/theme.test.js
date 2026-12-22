// Copyright (c) 2026 Maître Poisson.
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
  const weak = tokens.replace(/--gp-text-2:\s*#[0-9a-f]{6}/i, '--gp-text-2: #4a5160');
  assert.ok(contrastErrors(weak).some((e) => e.startsWith('--gp-text-2 on --gp-bg')));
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
