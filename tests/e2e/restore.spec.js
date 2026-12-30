// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { launchApp } = require('../helpers/launch');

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

test('tab restoration over four launches: order, active tab, no duplicates, option off and on again', { timeout: 240000 }, async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${request.url.slice(1)}</title><h1>${request.url}</h1>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-restore-'));
  const open = async () => {
    const g = await launchApp({ userDataDir: dir, language: 'en' });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    return { g, tabs, urls: async () => (await tabs()).map((t) => t.url), active: async () => (await tabs()).find((t) => t.active) };
  };

  let a = await open();
  try {
    await until(async () => (await a.active())?.title === 'Home', 'home');
    const create = async (url, wanted) => {
      await a.g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      await until(async () => (await a.active())?.url === wanted, 'tab ' + wanted);
    };
    await a.g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await a.active()).id, `${base}/a`]);
    await until(async () => (await a.active()).url === `${base}/a`, 'first page');
    await create(`${base}/b`, `${base}/b`);
    await create('guppy://home', 'guppy://home');
    await create('guppy://settings', 'guppy://settings');
    await a.g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await a.tabs()).find((t) => t.url === `${base}/b`).id);
    await until(async () => (await a.active()).url === `${base}/b`, 'tab b active');
  } finally {
    await a.g.close();
  }

  a = await open();
  try {
    const want = [`${base}/a`, `${base}/b`, 'guppy://settings'];
    await until(async () => JSON.stringify(await a.urls()) === JSON.stringify(want), 'tabs restored in order');
    await until(async () => (await a.active())?.url === `${base}/b`, 'active tab restored');
    await until(async () => (await a.tabs()).every((t) => !t.loading && t.title !== t.url), 'pages loaded');
    await sleep(500);
    assert.deepEqual(await a.urls(), want);
    await a.g.ui.evaluate(() => window.guppy.settings.set({ restoreTabs: false }));
  } finally {
    await a.g.close();
  }

  a = await open();
  try {
    await until(async () => (await a.tabs()).length === 1 && (await a.tabs())[0].title === 'Home', 'a single home tab');
    assert.deepEqual(await a.urls(), ['guppy://home']);
    await a.g.ui.evaluate(() => window.guppy.settings.set({ restoreTabs: true }));
    await a.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/a`);
    await until(async () => (await a.urls()).includes(`${base}/a`), 'tab a loaded');
  } finally {
    await a.g.close();
  }

  a = await open();
  try {
    await until(async () => JSON.stringify(await a.urls()) === JSON.stringify([`${base}/a`]), 'session re-enabled');
  } finally {
    await a.g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a restored session only loads the tab on screen and wakes the others on demand', { timeout: 240000 }, async () => {
  const hits = [];
  const server = http.createServer((request, response) => {
    const name = request.url.slice(1);
    if (name !== 'favicon.ico') hits.push(name);
    response.setHeader('content-type', 'text/html');
    response.end(`<title>Page ${name}</title><h1>${name}</h1>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-restore-asleep-'));
  const open = async () => {
    const g = await launchApp({ userDataDir: dir, language: 'en' });
    const tabs = () => g.ui.evaluate(() => window.guppy.tabs.list());
    return { g, tabs };
  };
  const summary = async (a) => (await a.tabs()).map((t) => [t.title, t.discarded, t.active]);

  let a = await open();
  try {
    await until(async () => (await a.tabs()).length === 1, 'home');
    await a.g.ui.evaluate(([id, u]) => window.guppy.tabs.navigate(id, u), [(await a.tabs())[0].id, `${base}/a`]);
    for (const name of ['b', 'c']) await a.g.ui.evaluate((u) => window.guppy.tabs.create(u), `${base}/${name}`);
    await until(async () => (await a.tabs()).map((t) => t.title).join() === 'Page a,Page b,Page c' && (await a.tabs()).every((t) => !t.loading), 'three pages');
    await a.g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await a.tabs())[1].id);
    await until(async () => (await a.tabs())[1].active, 'b active');
  } finally {
    await a.g.close();
  }

  hits.length = 0;
  a = await open();
  try {
    await until(async () => (await a.tabs()).length === 3 && !(await a.tabs())[1].loading, 'restored');
    await sleep(1500);
    assert.deepEqual(await summary(a), [['Page a', true, false], ['Page b', false, true], ['Page c', true, false]]);
    assert.deepEqual(hits, ['b']);
    await a.g.ui.evaluate((id) => window.guppy.tabs.activate(id), (await a.tabs())[2].id);
    await until(async () => hits.includes('c') && !(await a.tabs())[2].discarded && !(await a.tabs())[2].loading, 'c wakes up');
    assert.deepEqual(hits, ['b', 'c']);
  } finally {
    await a.g.close();
  }

  a = await open();
  try {
    await until(async () => (await a.tabs()).length === 3, 'restored again');
    assert.deepEqual((await summary(a)).map(([title]) => title), ['Page a', 'Page b', 'Page c'], 'a tab never woken keeps its title');
  } finally {
    await a.g.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
