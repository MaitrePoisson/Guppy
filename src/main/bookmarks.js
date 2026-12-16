const crypto = require('crypto');

// Bookmarks v2 on top of a JsonStore: a flat array of {id, type:'bookmark'|'folder', title, url?, parentId, addedAt}.
// Array order = display order among siblings; parentId null = root. An old entry without `type` is a root bookmark
// (normalized on read only: nothing is rewritten until something changes).
const MAX_ITEMS = 5000;
const MAX_DEPTH = 5;
const MAX_TITLE = 200;
const isBookmarkable = (url) => typeof url === 'string' && url.length <= 2048 && /^https?:\/\//i.test(url);
const cleanTitle = (t) => (typeof t === 'string' ? t.trim().slice(0, MAX_TITLE) : '');

function createBookmarks(rawStore) {
  // Every successful write tells the listeners (open guppy://bookmarks pages refresh themselves).
  const listeners = [];
  const store = { read: () => rawStore.read(), write: (v) => { rawStore.write(v); listeners.forEach((f) => f()); } };
  // Valid items only, with defaults filled in; a parent that is not a folder, or a chain too deep or cyclic, falls back to the root.
  const load = () => {
    const raw = store.read();
    if (!Array.isArray(raw)) return [];
    const items = [];
    for (const b of raw) {
      if (!b || typeof b.id !== 'string') continue;
      const folder = b.type === 'folder';
      if (folder ? !cleanTitle(b.title) : !isBookmarkable(b.url)) continue;
      const item = { id: b.id, type: folder ? 'folder' : 'bookmark', title: folder ? cleanTitle(b.title) : (typeof b.title === 'string' && b.title.trim() ? b.title : b.url), parentId: typeof b.parentId === 'string' ? b.parentId : null, addedAt: b.addedAt };
      if (!folder) item.url = b.url;
      items.push(item);
    }
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const i of items) {
      let n = 0;
      for (let p = i; p.parentId !== null; ) {
        const parent = byId.get(p.parentId);
        if (!parent || parent.type !== 'folder' || ++n >= MAX_DEPTH) { i.parentId = null; break; }
        p = parent;
      }
    }
    return items;
  };
  const children = (items, parentId) => items.filter((i) => i.parentId === parentId);
  const depthOf = (items, id) => { let d = 0; for (let p = items.find((i) => i.id === id); p; p = items.find((i) => i.id === p.parentId)) d++; return d; };
  const heightOf = (items, id) => 1 + Math.max(0, ...children(items, id).map((c) => heightOf(items, c.id)));
  const descendants = (items, id) => children(items, id).flatMap((c) => [c.id, ...descendants(items, c.id)]);
  const need = (items, id) => {
    const it = items.find((i) => i.id === id);
    if (!it) throw new Error('unknown item');
    return it;
  };
  const checkParent = (items, parentId) => {
    if (parentId === null) return;
    if (need(items, parentId).type !== 'folder') throw new Error('parent is not a folder');
  };

  const tree = () => {
    const items = load();
    const build = (parentId) => children(items, parentId).map((i) => (i.type === 'folder' ? { ...i, children: build(i.id) } : i));
    return build(null);
  };
  // Bookmarks only (no folders), in tree order.
  const list = () => {
    const flat = (nodes) => nodes.flatMap((n) => (n.type === 'folder' ? flat(n.children) : [n]));
    return flat(tree());
  };
  const has = (url) => load().some((b) => b.type === 'bookmark' && b.url === url);

  // Toggles the URL: removes it if present, otherwise appends it to the root. Returns true if it is now bookmarked.
  const toggle = (url, title) => {
    if (!isBookmarkable(url)) throw new Error('url not bookmarkable');
    const items = load();
    if (items.some((b) => b.url === url)) {
      store.write(items.filter((b) => b.url !== url));
      return false;
    }
    if (items.length >= MAX_ITEMS) throw new Error('too many bookmarks');
    store.write([...items, { id: crypto.randomUUID(), type: 'bookmark', title: cleanTitle(title) || url, url, parentId: null, addedAt: Date.now() }]);
    return true;
  };
  const addFolder = (title, parentId = null) => {
    const label = cleanTitle(title);
    if (!label) throw new Error('empty title');
    const items = load();
    checkParent(items, parentId);
    if (items.length >= MAX_ITEMS) throw new Error('too many bookmarks');
    if (depthOf(items, parentId) + 1 > MAX_DEPTH) throw new Error('too deep');
    const folder = { id: crypto.randomUUID(), type: 'folder', title: label, parentId, addedAt: Date.now() };
    store.write([...items, folder]);
    return folder;
  };
  const rename = (id, title) => {
    const label = cleanTitle(title);
    if (!label) throw new Error('empty title');
    const items = load();
    need(items, id).title = label;
    store.write(items);
    return true;
  };
  // Moves an item under parentId (null = root) at position `index` among its new siblings (clamped).
  const move = (id, parentId, index) => {
    const items = load();
    const it = need(items, id);
    checkParent(items, parentId);
    if (parentId !== null && (parentId === id || descendants(items, id).includes(parentId))) throw new Error('cannot move a folder into itself');
    if (depthOf(items, parentId) + heightOf(items, id) > MAX_DEPTH) throw new Error('too deep');
    const rest = items.filter((i) => i !== it);
    const sibs = children(rest, parentId);
    it.parentId = parentId;
    const at = Number.isInteger(index) && index >= 0 && index < sibs.length ? rest.indexOf(sibs[index]) : rest.length;
    rest.splice(at, 0, it);
    store.write(rest);
    return true;
  };
  // A folder takes its whole content with it.
  const remove = (id) => {
    const items = load();
    if (!items.some((i) => i.id === id)) return false;
    const gone = new Set([id, ...descendants(items, id)]);
    store.write(items.filter((i) => !gone.has(i.id)));
    return true;
  };
  // Merges parsed items ([{type, title, url?, addedAt?, children?}], see bookmarks-io.js) into the store: a folder is reused when
  // a sibling has the same title, a URL already in the same folder is a duplicate; new items go last. One write, one change event.
  const importTree = (nodes) => {
    const items = load();
    const before = items.length;
    const res = { added: 0, duplicates: 0, skipped: 0 };
    const walk = (list, parentId, depth) => {
      for (const n of list) {
        const folder = n && n.type === 'folder';
        const title = folder ? cleanTitle(n.title) : '';
        if (folder ? !title : !isBookmarkable(n && n.url)) { res.skipped++; continue; }
        if (!folder && items.some((i) => i.parentId === parentId && i.url === n.url)) { res.duplicates++; continue; }
        let it = folder && items.find((i) => i.type === 'folder' && i.parentId === parentId && i.title === title);
        if (!it) {
          if (depth + 1 > MAX_DEPTH || items.length >= MAX_ITEMS) { res.skipped++; continue; }
          const at = Number.isFinite(n.addedAt) ? n.addedAt : Date.now();
          it = folder ? { id: crypto.randomUUID(), type: 'folder', title, parentId, addedAt: at } : { id: crypto.randomUUID(), type: 'bookmark', title: cleanTitle(n.title) || n.url, url: n.url, parentId, addedAt: at };
          items.push(it);
          if (!folder) res.added++;
        }
        if (folder) walk(Array.isArray(n.children) ? n.children : [], it.id, depth + 1);
      }
    };
    walk(Array.isArray(nodes) ? nodes : [], null, 0);
    if (items.length > before) store.write(items);
    return res;
  };
  return { list, tree, has, toggle, addFolder, rename, move, remove, importTree, onChange: (f) => { listeners.push(f); } };
}

module.exports = { createBookmarks, isBookmarkable };
