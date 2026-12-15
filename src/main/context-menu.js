// Context menu (right click): links, editing, navigation. Without `openTab` (UI window): editing only.
const { Menu, clipboard } = require('electron');

function attachContextMenu(wc, win, { openTab, reload } = {}) {
  wc.on('context-menu', (_e, p) => {
    const link = openTab && /^https?:\/\//i.test(p.linkURL);
    const edit = p.isEditable
      ? [{ role: 'cut', label: 'Cut' }, { role: 'copy', label: 'Copy' }, { role: 'paste', label: 'Paste' }, { role: 'selectAll', label: 'Select All' }]
      : p.selectionText ? [{ role: 'copy', label: 'Copy' }] : [];
    const nav = openTab ? [
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: reload },
      { type: 'separator' },
      { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) },
    ] : [];
    const groups = [
      link ? [{ label: 'Open Link in New Tab', click: () => openTab(p.linkURL) }, { label: 'Copy Link Address', click: () => clipboard.writeText(p.linkURL) }] : [],
      edit,
      nav,
    ].filter((g) => g.length);
    if (!groups.length) return;
    const items = groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
    Menu.buildFromTemplate(items).popup({ window: win });
  });
}

module.exports = { attachContextMenu };
