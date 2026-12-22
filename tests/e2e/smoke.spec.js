// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { launchApp } = require('../helpers/launch');

const TOLERATED_UNTIL_COMMANDS = /Command [a-z0-9_]+ not found|[a-z0-9_]+ not allowed. Command not found|Cannot read properties of undefined/;

test('Guppy starts and shows the interface', async () => {
  const g = await launchApp({ language: 'en' });
  try {
    const errors = [];
    g.ui.on('pageerror', (error) => errors.push(error.message));
    g.ui.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await g.ui.reload();
    await g.ui.waitForLoadState('load');
    const state = await g.ui.evaluate(() => window.__TAURI__.core.invoke('test_state'));
    assert.ok(state.webviews.some((w) => w.label === 'ui-1'), 'ui webview present');
    assert.ok(state.windows.includes('main'), 'main window present');
    assert.ok((await g.ui.title()) !== undefined);
    assert.equal(await g.ui.evaluate(() => typeof window.guppy.tabs.create + typeof window.guppy.tabs.onUpdate), 'functionfunction');
    assert.ok(await g.ui.locator('#tabs, .tab, button').first().count() > 0, 'interface elements are rendered');
    await g.screenshot('tauri-smoke');
    const unexpected = errors.filter((message) => !TOLERATED_UNTIL_COMMANDS.test(message));
    assert.deepEqual(unexpected, []);
  } finally {
    await g.close();
  }
});

test('a second launch on the same profile works after the first one is stopped', async () => {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'guppy-relaunch-'));
  const first = await launchApp({ userDataDir: dir, language: 'fr' });
  const { port } = first;
  await first.close();
  const second = await launchApp({ userDataDir: dir });
  try {
    assert.notEqual(second.port, port);
    assert.ok(second.ui.url().includes('tauri.localhost'));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).language, 'fr');
  } finally {
    await second.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
