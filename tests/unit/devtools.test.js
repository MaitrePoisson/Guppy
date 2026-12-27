// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { CHANNELS } = require('../../tauri-bridge');

const ROOT = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const locale = (lang) => JSON.parse(read(`src/i18n/locales/${lang}.json`));
const keysOf = (messages) => Object.keys(messages).filter((k) => k.startsWith('devtools.')).sort();

test('inspector: the devtools.* keys are the same in English and French, none empty', () => {
  const [en, fr] = [locale('en'), locale('fr')];
  assert.ok(keysOf(en).length >= 14);
  assert.deepEqual(keysOf(fr), keysOf(en));
  for (const k of keysOf(en)) assert.ok(en[k] && fr[k], k);
});

test('inspector: every key the page and its script use exists in English', () => {
  const en = locale('en');
  const html = read('src/devtools/devtools.html');
  const js = read('src/devtools/devtools.js') + read('src/devtools/console.js') + read('src/devtools/budget.js');
  const used = [...html.matchAll(/data-i18n(?:-[a-z-]+)?="(devtools\.[A-Za-z.]+)"/g), ...js.matchAll(/'(devtools\.[A-Za-z.]+)'/g)].map((m) => m[1]);
  assert.ok(used.length >= 14);
  assert.deepEqual([...new Set(used)].filter((k) => !(k in en)), []);
});

test('inspector: the console never inserts a message as HTML', () => {
  const js = read('src/devtools/console.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  const en = locale('en');
  for (const level of ['error', 'warn', 'log']) assert.ok(en[`devtools.con.level.${level}`], level);
});

test('inspector: the page only calls what the devtools bridge surface offers', () => {
  const surface = CHANNELS.devtools.guppyDevtools;
  const offered = new Set([...Object.keys(surface.calls), ...Object.keys(surface.events)]);
  const called = new Set([...(read('src/devtools/devtools.js') + read('src/devtools/console.js') + read('src/devtools/budget.js')).matchAll(/\bapi\.(\w+)/g)].map((m) => m[1]));
  assert.ok(called.size >= 8);
  assert.deepEqual([...called].filter((name) => !offered.has(name)), []);
});

test('inspector: the page has the tablist, the dock toggle, the native button and the close button', () => {
  const html = read('src/devtools/devtools.html');
  assert.match(html, /role="tablist"/);
  assert.equal((html.match(/role="tab"\s/g) || []).length, 3);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 3);
  for (const id of ['dock', 'full', 'close']) assert.match(html, new RegExp(`id="${id}"`));
  assert.match(html, /id="dock"[^>]*aria-pressed="false"/);
  assert.match(html, /i-dock/);
  assert.match(html, /id="grip"[^>]*role="separator"[^>]*tabindex="0"/);
});
