const crypto = require('crypto');

// Historique au-dessus d'un JsonStore : [{id,title,url,visitedAt}], plus récent en premier, plafonné.
const MAX = 5000;
const isRecordable = (url) => typeof url === 'string' && url.length <= 2048 && /^(https?|file):\/\//i.test(url);
const clean = (title, url) => (typeof title === 'string' && title.trim() ? title.trim().slice(0, 200) : url);

function createHistory(store) {
  const all = () => {
    const raw = store.read();
    return Array.isArray(raw) ? raw.filter((h) => h && typeof h.id === 'string' && isRecordable(h.url) && Number.isFinite(h.visitedAt)).map((h) => (typeof h.title === 'string' ? h : { ...h, title: h.url })) : [];
  };
  // Filtre insensible à la casse sur le titre et l'URL (sous-chaîne).
  const list = (query) => {
    const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
    const items = all();
    return q ? items.filter((h) => h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) : items;
  };
  // Enregistre une visite ; un même URL consécutif (rechargement) n'ajoute rien. Renvoie true si ajoutée.
  const add = (url, title, now = Date.now()) => {
    if (!isRecordable(url)) return false;
    const items = all();
    if (items[0]?.url === url) return false;
    store.write([{ id: crypto.randomUUID(), title: clean(title, url), url, visitedAt: now }, ...items].slice(0, MAX));
    return true;
  };
  // Met à jour le titre de la visite la plus récente de cet URL (le titre arrive après la navigation).
  const setTitle = (url, title) => {
    const items = all();
    const h = items.find((x) => x.url === url);
    const next = clean(title, url);
    if (!h || h.title === next) return false;
    h.title = next;
    store.write(items);
    return true;
  };
  const get = (id) => all().find((h) => h.id === id);
  const remove = (id) => {
    const items = all();
    const next = items.filter((h) => h.id !== id);
    if (next.length !== items.length) store.write(next);
    return next.length !== items.length;
  };
  const clear = () => store.write([]);
  return { list, add, setTitle, get, remove, clear };
}

module.exports = { createHistory, isRecordable };
