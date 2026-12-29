// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { launchApp, ensureBuilt, ROOT } = require('../tests/helpers/launch');

const OUT = path.join(ROOT, 'docs', 'screenshots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BOOKMARKS = [
  ['f1', 'folder', 'Reading', null],
  ['b1', 'bookmark', 'The Rust Programming Language', 'https://www.rust-lang.org/', null],
  ['b2', 'bookmark', 'Tauri', 'https://tauri.app/', null],
  ['b3', 'bookmark', 'MDN Web Docs', 'https://developer.mozilla.org/', null],
  ['b4', 'bookmark', 'Wikipedia', 'https://www.wikipedia.org/', 'f1'],
  ['b5', 'bookmark', 'Hacker News', 'https://news.ycombinator.com/', 'f1'],
  ['b6', 'bookmark', 'DuckDuckGo', 'https://duckduckgo.com/', 'f1'],
].map(([id, type, title, url, parentId], i) => type === 'folder'
  ? { id, type, title, url: null, parentId: null, addedAt: Date.now() - 100000 }
  : { id, type, title, url, parentId: parentId ?? (url && id === 'b1' ? null : parentId), addedAt: Date.now() - 90000 + i });

const PAGES = [
  ['The Rust Programming Language', 'https://www.rust-lang.org/'],
  ['Tauri 2.0', 'https://tauri.app/'],
  ['MDN Web Docs', 'https://developer.mozilla.org/'],
  ['Wikipedia', 'https://www.wikipedia.org/'],
  ['DuckDuckGo', 'https://duckduckgo.com/'],
  ['Hacker News', 'https://news.ycombinator.com/'],
];

async function main() {
  ensureBuilt();
  fs.mkdirSync(OUT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-readme-'));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify(BOOKMARKS));
  const now = Date.now();
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify(PAGES.map(([title, url], i) => ({ id: 'h' + i, title, url, visitedAt: now - i * 900000 }))));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-readme-shots-'));
  try {
    const act = async () => (await g.ui.evaluate(() => window.guppy.tabs.list())).find((t) => t.active);
    const open = async (url, title) => {
      const created = await g.ui.evaluate((u) => window.guppy.tabs.create(u), url);
      for (let i = 0; i < 100; i++) { const t = await act(); if (t && t.title === title && !t.loading) return created; await sleep(100); }
      throw new Error('timed out: ' + url);
    };
    const shoot = async (name, urlPart) => {
      await sleep(600);
      const top = path.join(tmp, name + '-ui.png');
      const body = path.join(tmp, name + '-page.png');
      await g.ui.screenshot({ path: top });
      await (await g.page(urlPart)).screenshot({ path: body });
      execFileSync(process.env.PYTHON || 'python3', ['-I', path.join(__dirname, 'compose-shot.py'), top, body, path.join(OUT, name + '.png')]);
    };
    for (let i = 0; i < 100 && (await act())?.title !== 'Home'; i++) await sleep(100);
    await open('guppy://bookmarks', 'Bookmarks');
    await open('guppy://history', 'History');
    await open('guppy://themes', 'Themes');
    await open('guppy://settings', 'Settings');
    await shoot('settings', 'guppy.localhost/settings');
    const tabs = await g.ui.evaluate(() => window.guppy.tabs.list());
    const by = (title) => tabs.find((t) => t.title === title).id;
    for (const [name, title, part] of [['bookmarks', 'Bookmarks', 'bookmarks'], ['history', 'History', 'history'], ['themes', 'Themes', 'themes'], ['home', 'Home', 'home']]) {
      await g.ui.evaluate((id) => window.guppy.tabs.activate(id), by(title));
      await shoot(name, 'guppy.localhost/' + part);
    }
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), by('Themes'));
    await (await g.page('guppy.localhost/themes')).click('[data-id="builtin-dusk"] [data-act="use"]');
    await g.ui.evaluate((id) => window.guppy.tabs.activate(id), by('Home'));
    await sleep(600);
    await shoot('home-theme', 'guppy.localhost/home');
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
