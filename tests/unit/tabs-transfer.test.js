const test = require('node:test');
const assert = require('node:assert');
const { createTabManager } = require('../../src/main/tabs');
const { placeWindow } = require('../../src/main/windows');
const { registerIpc } = require('../../src/main/ipc');

// Fake window and fake tab (a record shaped like the ones `create` builds) : no Electron needed.
const fakeWin = () => {
  const children = new Set();
  return { children, isDestroyed: () => false, getContentSize: () => [800, 600], on() {}, contentView: { addChildView: (v) => children.add(v), removeChildView: (v) => children.delete(v) } };
};
const fakeTab = (id, owner = null) => {
  const wc = { getURL: () => `http://x/${id}`, getTitle: () => `T${id}`, isLoading: () => false, focus() {}, navigationHistory: { canGoBack: () => false, canGoForward: () => false } };
  return { id, favicon: null, owner, view: { webContents: wc, setBounds() {} } };
};
const manager = () => {
  const win = fakeWin();
  const updates = [];
  const m = createTabManager(win, { settings: { get: () => ({}) }, bookmarks: { has: () => false }, history: {}, session: {}, t: (k) => k, onUpdate: (l) => updates.push(l) });
  return { m, win, updates };
};

test('detach removes the tab and its view, the next tab becomes active', () => {
  const { m, win } = manager();
  const [a, b, c] = [fakeTab(1), fakeTab(2), fakeTab(3)];
  for (const t of [a, b, c]) m.adopt(t);
  m.activate(2);
  const rec = m.detach(2);
  assert.strictEqual(rec, b); // same record, same view: the page is not reloaded
  assert.ok(!win.children.has(b.view));
  assert.deepStrictEqual(m.list().map((t) => [t.id, t.active]), [[1, false], [3, true]]);
  assert.ok(win.children.has(c.view) && !m.has(2));
});

test('adopt puts the tab at the given index (clamped), last by default, and activates it', () => {
  const { m } = manager();
  for (const t of [fakeTab(1), fakeTab(2), fakeTab(3)]) m.adopt(t);
  m.adopt(fakeTab(4), 1);
  assert.deepStrictEqual(m.list().map((t) => [t.id, t.active]), [[1, false], [4, true], [2, false], [3, false]]);
  m.adopt(fakeTab(5), 99);
  assert.deepStrictEqual(m.list().map((t) => t.id), [1, 4, 2, 3, 5]);
  m.adopt(fakeTab(6), 0);
  assert.strictEqual(m.list()[0].id, 6);
});

test('detaching the last tab leaves the manager empty (no replacement tab)', () => {
  const { m, win, updates } = manager();
  m.adopt(fakeTab(1));
  m.detach(1);
  assert.deepStrictEqual(m.list(), []);
  assert.strictEqual(win.children.size, 0);
  assert.deepStrictEqual(updates.at(-1), []);
});

test('adopt attaches the tab as active and its events now reach the new window', () => {
  const src = manager();
  const dst = manager();
  const t = fakeTab(1);
  src.m.adopt(t);
  dst.m.adopt(fakeTab(2));
  const moved = src.m.detach(1);
  dst.m.adopt(moved);
  assert.deepStrictEqual(dst.m.list().map((x) => [x.id, x.active]), [[2, false], [1, true]]);
  assert.ok(dst.win.children.has(t.view) && !src.win.children.has(t.view));
  const before = src.updates.length;
  const after = dst.updates.length;
  moved.owner.emit(); // what a title/favicon/navigation listener calls
  assert.strictEqual(src.updates.length, before);
  assert.strictEqual(dst.updates.length, after + 1);
});

test('detach and adopt refuse unknown or duplicate tabs', () => {
  const { m } = manager();
  m.adopt(fakeTab(1));
  assert.throws(() => m.detach(9), /Unknown tab/);
  assert.throws(() => m.adopt(fakeTab(1)), /already here/);
});

test('detach closes the login dialog of the moved tab', () => {
  const closed = [];
  const win = fakeWin();
  const m = createTabManager(win, { settings: { get: () => ({}) }, bookmarks: { has: () => false }, history: {}, session: {}, t: (k) => k, onUpdate() {}, auth: { closeFor: (wc) => closed.push(wc) } });
  const t = fakeTab(1);
  m.adopt(t);
  m.detach(1);
  assert.deepStrictEqual(closed, [t.view.webContents]);
});

test('placeWindow keeps the window inside the work area', () => {
  const work = { x: 0, y: 0, width: 1920, height: 1040 };
  assert.deepStrictEqual(placeWindow({ x: 100, y: 50 }, work), { x: 100, y: 50, width: 1100, height: 720 });
  assert.deepStrictEqual(placeWindow({ x: 1900, y: 1000 }, work), { x: 820, y: 320, width: 1100, height: 720 });
  assert.deepStrictEqual(placeWindow({ x: -500, y: -9 }, work), { x: 0, y: 0, width: 1100, height: 720 });
  assert.deepStrictEqual(placeWindow({ x: -1900, y: 10 }, { x: -1920, y: 0, width: 1280, height: 680 }), { x: -1900, y: 0, width: 1100, height: 680 }); // second screen on the left, smaller than the window
});

test('tabs:detach, tabs:adopt and tabs:menu validate their arguments', async () => {
  const handlers = {};
  const moves = [];
  const mk = (id, has) => ({ win: { id, webContents: {} }, tabs: { has: (t) => has.includes(t) } });
  const A = mk(1, [5]);
  const B = mk(2, []);
  const windows = { contextFor: (wc) => (wc === 'a' ? A : wc === 'b' ? B : undefined), all: () => [A, B] };
  registerIpc({ handle: (n, f) => { handlers[n] = f; } }, { windows, shortcuts: { popupTab: (...a) => moves.push(['menu', a[1]]) }, moveTab: (s, id, d) => moves.push([s.win.id, id, d]) });
  const call = (n, from, ...args) => handlers[n]({ sender: from }, ...args);
  await call('tabs:detach', 'a', 5, 300, -40);
  assert.deepStrictEqual(moves.pop(), [1, 5, { x: 300, y: -40 }]);
  for (const bad of [['x', 1, 1], [5, 1.5, 1], [5, 1, 99999], [5, 1, NaN]]) assert.throws(() => call('tabs:detach', 'a', ...bad), /invalid/);
  assert.throws(() => call('tabs:detach', 'a', 6, 1, 1), /Unknown tab/); // not a tab of the sender's window
  await call('tabs:adopt', 'b', 1, 5);
  assert.deepStrictEqual(moves.pop(), [1, 5, B]);
  await call('tabs:adopt', 'b', 1, 5, 2);
  assert.deepStrictEqual(moves.pop(), [1, 5, B]);
  for (const bad of ['1', 1.5, null, NaN]) assert.throws(() => call('tabs:adopt', 'b', 1, 5, bad), /invalid/); // index: an integer, or absent
  assert.throws(() => call('tabs:adopt', 'a', 1, 5), /unknown source/); // own window
  assert.throws(() => call('tabs:adopt', 'b', 1, 6), /unknown source/); // not a tab of that window
  assert.throws(() => call('tabs:adopt', 'b', 7, 5), /unknown source/);
  assert.throws(() => call('tabs:adopt', 'b', '1', 5), /invalid/);
  assert.throws(() => call('tabs:detach', 'zzz', 5, 1, 1), /unknown window/);
  await call('tabs:menu', 'a', 5, 10, 10);
  assert.deepStrictEqual(moves.pop(), ['menu', 5]);
  assert.throws(() => call('tabs:menu', 'a', 6, 10, 10), /Unknown tab/);
});
