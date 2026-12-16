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

// Position of a window dropped at screen point (x, y): its top-left corner under the pointer, kept inside the work area of the screen.
function placeWindow({ x, y }, work, size = { width: 1100, height: 720 }) {
  const width = Math.min(size.width, work.width);
  const height = Math.min(size.height, work.height);
  return { x: Math.max(work.x, Math.min(x, work.x + work.width - width)), y: Math.max(work.y, Math.min(y, work.y + work.height - height)), width, height };
}

module.exports = { createWindows, placeWindow };
