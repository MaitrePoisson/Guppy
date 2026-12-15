const list = document.getElementById('list');
const empty = document.getElementById('empty');

function row(b) {
  const li = document.createElement('li');
  li.className = 'bm';
  const a = document.createElement('a');
  a.className = 'open';
  a.href = b.url;
  a.title = b.url;
  const t = document.createElement('span');
  t.textContent = b.title;
  const u = document.createElement('small');
  u.textContent = b.url;
  a.append(t, u);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(b.url); });
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '\u00d7';
  del.title = del.ariaLabel = 'Remove this bookmark';
  del.addEventListener('click', async () => { await window.guppyInternal.bookmarks.remove(b.id); load(); });
  li.append(a, del);
  return li;
}

async function load() {
  const items = await window.guppyInternal.bookmarks.list();
  list.replaceChildren(...items.map(row));
  empty.hidden = items.length > 0;
}
load();
