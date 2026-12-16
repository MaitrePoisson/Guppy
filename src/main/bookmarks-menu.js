// Native menus of the bookmarks bar (HTML menus would be drawn under the tab's WebContentsView).
const { Menu } = require('electron');

const MAX_LABEL = 60;
// '&' is a mnemonic marker in native menus: doubled so that a title shows as typed.
const label = (s) => (s.length > MAX_LABEL ? s.slice(0, MAX_LABEL - 1) + '…' : s).replace(/&/g, '&&');

function createBookmarksMenu({ bookmarks, t, refreshAll }) {
  const find = (nodes, id) => {
    for (const n of nodes) {
      const hit = n.id === id ? n : n.children && find(n.children, id);
      if (hit) return hit;
    }
    return null;
  };
  const popup = (ctx, template, x, y) => Menu.buildFromTemplate(template).popup({ window: ctx.win, x, y });
  const navigate = (ctx) => (url) => {
    const id = ctx.tabs.list().find((tab) => tab.active)?.id;
    if (id !== undefined) ctx.tabs.navigate(id, url);
  };
  // Folders become submenus; choosing a bookmark opens it in the current tab.
  const template = (nodes, open) => (nodes.length
    ? nodes.map((n) => (n.type === 'folder' ? { label: label(n.title), submenu: template(n.children, open) } : { label: label(n.title), click: () => open(n.url) }))
    : [{ label: t('bookmarksBar.empty'), enabled: false }]);

  return {
    open(ctx, id) {
      const n = find(bookmarks.tree(), id);
      if (n?.type === 'bookmark') navigate(ctx)(n.url);
    },
    folder(ctx, id, x, y) {
      const n = find(bookmarks.tree(), id);
      if (n?.type === 'folder') popup(ctx, template(n.children, navigate(ctx)), x, y);
    },
    // Right click on a bar item.
    item(ctx, id, x, y) {
      const n = find(bookmarks.tree(), id);
      if (!n) return;
      popup(ctx, [
        ...(n.type === 'bookmark' ? [{ label: t('bookmarksBar.openNewTab'), click: () => ctx.tabs.create(n.url) }] : []),
        { label: t('bookmarksBar.rename'), click: () => ctx.tabs.openInternal('bookmarks') }, // renaming happens in the manager
        { label: t('bookmarksBar.delete'), click: () => { bookmarks.remove(id); refreshAll(); } },
      ], x, y);
    },
    // Root items that did not fit in the bar, in bar order.
    overflow(ctx, ids, x, y) {
      popup(ctx, template(bookmarks.tree().filter((n) => ids.includes(n.id)), navigate(ctx)), x, y);
    },
  };
}

module.exports = { createBookmarksMenu };
