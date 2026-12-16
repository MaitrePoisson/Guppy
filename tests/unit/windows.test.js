const test = require('node:test');
const assert = require('node:assert');
const { createWindows } = require('../../src/main/windows');

// Fake window context: a UI webContents and the tab views it owns.
const fakeCtx = (tabViews = []) => {
  const ui = {};
  return { ui, views: tabViews, win: { webContents: ui }, tabs: { idOf: (wc) => (tabViews.includes(wc) ? tabViews.indexOf(wc) + 1 : undefined) } };
};

test('contextFor finds the window of a UI view and of a tab view', () => {
  const view = {};
  const a = fakeCtx();
  const b = fakeCtx([view]);
  const windows = createWindows();
  windows.add(a);
  windows.add(b);
  assert.strictEqual(windows.contextFor(a.ui), a);
  assert.strictEqual(windows.contextFor(b.ui), b);
  assert.strictEqual(windows.contextFor(view), b);
  assert.strictEqual(windows.contextFor({}), undefined);
});

test('focused returns the focused window, else the most recent one', () => {
  const windows = createWindows();
  const a = windows.add(fakeCtx());
  const b = windows.add(fakeCtx());
  assert.strictEqual(windows.focused(a.win), a);
  assert.strictEqual(windows.focused(null), b);
  windows.remove(b);
  assert.strictEqual(windows.focused(b.win), a);
  assert.strictEqual(windows.count(), 1);
});

test('tab ids are unique across windows', () => {
  const windows = createWindows();
  const ids = [windows.newTabId(), windows.newTabId(), windows.newTabId()];
  assert.deepStrictEqual(ids, [1, 2, 3]);
});
