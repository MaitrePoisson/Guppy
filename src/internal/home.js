// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  if (q) window.guppyInternal.openUrl(q);
});

const favs = document.getElementById('favorites');
window.guppyInternal.bookmarks.list().then((items) => {
  if (!items.length) return;
  favs.replaceChildren(...items.slice(0, 24).map((b) => {
    const a = document.createElement('a');
    a.className = 'list-row fav';
    a.href = b.url;
    a.title = b.url;
    const ico = document.createElement('div');
    ico.className = 'ico';
    ico.textContent = ((b.title || '').match(/[\p{L}\p{N}]/u) || ['★'])[0].toUpperCase();
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = b.title;
    a.append(ico, t);
    a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(b.url); });
    return a;
  }));
});
