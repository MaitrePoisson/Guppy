const fs = require('fs');
const { parseNetscape, toNetscape, MAX_BYTES } = require('./bookmarks-io');

// Native dialogs and file access for the bookmarks import/export: the renderer never supplies a path.
// Every call resolves to { status: 'ok' | 'canceled' | 'invalid' | 'error', ... }; a cancelled dialog changes nothing.
function createBookmarksFile({ bookmarks, dialog, t }) {
  const filters = [{ name: t('bookmarks.fileFilter'), extensions: ['html', 'htm'] }];

  async function importFrom(win) {
    const pick = await dialog.showOpenDialog(win, { title: t('bookmarks.import'), properties: ['openFile'], filters });
    if (pick.canceled || !pick.filePaths?.[0]) return { status: 'canceled' };
    let items;
    try {
      const file = pick.filePaths[0];
      if ((await fs.promises.stat(file)).size > MAX_BYTES) return { status: 'invalid' };
      ({ items } = parseNetscape(await fs.promises.readFile(file)));
    } catch { return { status: 'invalid' }; } // unreadable and not-a-bookmarks-file look the same to the user
    return { status: 'ok', ...bookmarks.importTree(items) };
  }

  async function exportTo(win) {
    const pick = await dialog.showSaveDialog(win, { title: t('bookmarks.export'), defaultPath: 'bookmarks.html', filters });
    if (pick.canceled || !pick.filePath) return { status: 'canceled' };
    try {
      await fs.promises.writeFile(pick.filePath, toNetscape(bookmarks.tree()), 'utf8');
    } catch { return { status: 'error' }; }
    return { status: 'ok' };
  }

  return { import: importFrom, export: exportTo };
}

module.exports = { createBookmarksFile };
