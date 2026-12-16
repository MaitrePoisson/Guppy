const list = document.getElementById('list');
const empty = document.getElementById('empty');

function row(b) {
  const li = document.createElement('li');
  li.className = 'bm';
  const a = document.createElement('a');
  a.className = 'open';
  a.href = b.url;
  a.title = b.url;
  const name = document.createElement('span');
  name.textContent = b.title;
  const u = document.createElement('small');
  u.textContent = b.url;
  a.append(name, u);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(b.url); });
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '\u00d7';
  del.title = del.ariaLabel = t('bookmarks.remove');
  del.addEventListener('click', async () => { await window.guppyInternal.bookmarks.remove(b.id); load(); });
  li.append(a, del);
  return li;
}

async function load() {
  const items = await window.guppyInternal.bookmarks.list();
  list.replaceChildren(...items.map(row));
  empty.hidden = items.length > 0;
}
window.i18nReady.then(load);
window.onLanguage(load);
