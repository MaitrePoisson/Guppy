// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { launchApp } = require('../helpers/launch');

const invoke = (page, command, args) => page.evaluate(([c, a]) => window.__TAURI__.core.invoke(c, a).then((v) => ({ ok: v }), (e) => ({ err: String(e) })), [command, args]);

test('bookmarks commands read the old format, edit the tree and persist it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guppy-bm-'));
  fs.writeFileSync(path.join(dir, 'bookmarks.json'), JSON.stringify([
    { id: 'b1', title: 'Guppy', url: 'https://example.com/', addedAt: 1 },
    { id: 'bad', url: 'javascript:alert(1)' },
  ]));
  const g = await launchApp({ userDataDir: dir, language: 'en' });
  try {
    assert.deepEqual((await invoke(g.ui, 'bookmarks_list')).ok.map((b) => [b.id, b.type, b.parentId]), [['b1', 'bookmark', null]]);
    const folder = (await invoke(g.ui, 'bookmarks_add_folder', { title: '  Work  ' })).ok;
    assert.equal(folder.title, 'Work');
    assert.equal(folder.type, 'folder');
    assert.equal((await invoke(g.ui, 'bookmarks_move', { id: 'b1', parentId: folder.id, index: 0 })).ok, true);
    const tree = (await invoke(g.ui, 'bookmarks_tree')).ok;
    assert.deepEqual(tree.map((n) => [n.title, (n.children || []).map((c) => c.id)]), [['Work', ['b1']]]);
    assert.match((await invoke(g.ui, 'bookmarks_move', { id: folder.id, parentId: folder.id, index: 0 })).err, /into itself/);
    assert.match((await invoke(g.ui, 'bookmarks_rename', { id: folder.id, title: '   ' })).err, /empty title/);
    assert.equal((await invoke(g.ui, 'bookmarks_rename', { id: folder.id, title: 'Jobs' })).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'bookmarks.json'), 'utf8')).find((i) => i.id === folder.id).title, 'Jobs');
    assert.equal((await invoke(g.ui, 'bookmarks_remove', { id: folder.id })).ok, true);
    assert.equal((await invoke(g.ui, 'bookmarks_remove', { id: folder.id })).ok, false);
    assert.deepEqual((await invoke(g.ui, 'bookmarks_list')).ok, []);
  } finally {
    await g.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
