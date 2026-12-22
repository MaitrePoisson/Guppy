// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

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

test('Tab race: repeated Ctrl+W and quick create/close leave no orphan webview', { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-race-e2e-'));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    const invoke = (command, args = {}) => g.ui.evaluate(({ c, a }) => window.__TAURI__.core.invoke(c, a), { c: command, a: args });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    const pages = async () => (await invoke('test_state')).webviews.filter((w) => w.label.startsWith('tab-'));
    const consistent = async () => {
      const listed = await tabs();
      const views = await pages();
      const names = views.map((w) => w.label).sort();
      const expected = listed.filter((t) => !t.discarded).map((t) => `tab-${t.id}`).sort();
      const active = listed.find((t) => t.active);
      const shown = views.filter((w) => w.visible).map((w) => w.label);
      return names.length === expected.length && names.every((n, i) => n === expected[i]) && shown.length === 1 && shown[0] === `tab-${active.id}`;
    };
    await until(async () => (await tabs()).length === 1 && (await pages()).length === 1, 'first tab');

    for (let i = 0; i < 10; i++) {
      await invoke('test_shortcut', { chord: 'ctrl+w' });
      await sleep(40);
    }
    await until(consistent, 'one webview after ten Ctrl+W at 40 ms');
    assert.equal((await tabs()).length, 1);

    const tasks = [];
    for (let i = 0; i < 20; i++) {
      tasks.push(invoke('test_shortcut', { chord: i % 3 === 2 ? 'ctrl+w' : 'ctrl+t' }));
      await sleep(15);
    }
    await Promise.all(tasks);
    for (let i = 0; i < 20; i++) {
      await invoke('test_shortcut', { chord: i % 2 ? 'ctrl+w' : 'ctrl+t' });
      await sleep(10);
    }
    await until(consistent, 'webviews match the listed tabs after the burst');
    await sleep(500);
    assert.ok(await consistent(), 'still consistent once settled');
    const final = await tabs();
    assert.equal((await pages()).length, final.length);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
