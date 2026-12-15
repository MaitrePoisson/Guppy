const crypto = require('crypto');

// Bookmarks on top of a JsonStore: [{id,title,url,addedAt}], unique by URL, newest first.
const MAX = 1000;
const isBookmarkable = (url) => typeof url === 'string' && url.length <= 2048 && /^https?:\/\//i.test(url);

function createBookmarks(store) {
  const list = () => {
    const raw = store.read();
    return Array.isArray(raw) ? raw.filter((b) => b && typeof b.id === 'string' && isBookmarkable(b.url)) : [];
  };
  const has = (url) => list().some((b) => b.url === url);
  // Toggles the URL: removes it if present, otherwise adds it. Returns true if it is now bookmarked.
  const toggle = (url, title) => {
    if (!isBookmarkable(url)) throw new Error('url not bookmarkable');
    const all = list();
    if (all.some((b) => b.url === url)) {
      store.write(all.filter((b) => b.url !== url));
      return false;
    }
    const label = typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : url;
    store.write([{ id: crypto.randomUUID(), title: label, url, addedAt: Date.now() }, ...all].slice(0, MAX));
    return true;
  };
  const remove = (id) => {
    const all = list();
    const next = all.filter((b) => b.id !== id);
    if (next.length !== all.length) store.write(next);
    return next.length !== all.length;
  };
  return { list, has, toggle, remove };
}

module.exports = { createBookmarks, isBookmarkable };
