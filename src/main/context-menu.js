// Context menu (right click): links, editing, navigation. Without `openTab` (UI window): editing only. Labels are read at each click (`t`).
const { Menu, clipboard } = require('electron');

// `win` may be a function: a tab can change window (detach/adopt).
function attachContextMenu(wc, win, { openTab, reload, t }) {
  wc.on('context-menu', (_e, p) => {
    const link = openTab && /^https?:\/\//i.test(p.linkURL);
    const edit = p.isEditable
      ? [{ role: 'cut', label: t('edit.cut') }, { role: 'copy', label: t('edit.copy') }, { role: 'paste', label: t('edit.paste') }, { role: 'selectAll', label: t('edit.selectAll') }]
      : p.selectionText ? [{ role: 'copy', label: t('edit.copy') }] : [];
    const nav = openTab ? [
      { label: t('toolbar.back'), enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: t('toolbar.forward'), enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: t('toolbar.reload'), click: reload },
      { type: 'separator' },
      { label: t('ctx.inspect'), click: () => wc.inspectElement(p.x, p.y) },
    ] : [];
    const groups = [
      link ? [{ label: t('ctx.openLink'), click: () => openTab(p.linkURL) }, { label: t('ctx.copyLink'), click: () => clipboard.writeText(p.linkURL) }] : [],
      edit,
      nav,
    ].filter((g) => g.length);
    if (!groups.length) return;
    const items = groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
    Menu.buildFromTemplate(items).popup({ window: typeof win === 'function' ? win() : win });
  });
}

module.exports = { attachContextMenu };
