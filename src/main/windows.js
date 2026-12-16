// Registry of window contexts { win, tabs }: finds the window that owns a webContents (UI view, tab view or find overlay).
function createWindows() {
  const contexts = [];
  let lastTabId = 0;
  return {
    newTabId: () => ++lastTabId, // shared by every window: tab ids are unique, so a tab can move between windows
    add(ctx) { contexts.push(ctx); return ctx; },
    remove(ctx) { const i = contexts.indexOf(ctx); if (i >= 0) contexts.splice(i, 1); },
    all: () => [...contexts],
    count: () => contexts.length,
    contextFor: (wc) => contexts.find((c) => c.win.webContents === wc || c.tabs.idOf(wc) !== undefined || c.find?.owns(wc)),
    // Context of the focused BrowserWindow (menu accelerators), else the most recent one.
    focused: (focusedWin) => contexts.find((c) => c.win === focusedWin) ?? contexts[contexts.length - 1],
  };
}

module.exports = { createWindows };
