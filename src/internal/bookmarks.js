// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const list = document.getElementById('list');
const side = document.getElementById('folders');
const heading = document.getElementById('folder-title');
const empty = document.getElementById('empty');
const filter = document.getElementById('filter');
const errorBox = document.getElementById('error');
const resultBox = document.getElementById('result');
const api = window.guppyInternal.bookmarks;

let roots = [];
const collapsed = new Set();
let edit = null;
let drag = null;
let refocus = null;
let current = null;

const walk = (nodes, fn, parent = null) => nodes.forEach((n) => { fn(n, parent); if (n.children) walk(n.children, fn, n); });
const find = (id) => { let hit; walk(roots, (n, parent) => { if (n.id === id) hit = { node: n, parent }; }); return hit; };
const siblingsOf = (id) => (find(id)?.parent?.children ?? roots);
const countIn = (n) => { let c = 0; walk(n.children ?? [], () => c++); return c; };
const isInside = (node, id) => { let hit = node.id === id; walk(node.children ?? [], (n) => { if (n.id === id) hit = true; }); return hit; };

const fail = () => { errorBox.textContent = t('bookmarks.error'); };
async function run(call) {
  errorBox.textContent = '';
  try { await call(); } catch { fail(); }
  edit = null;
  await load();
}
const move = (id, parentId, index) => run(() => api.move(id, parentId, index));

const icon = (name, size = 16) => `<svg width="${size}" height="${size}" aria-hidden="true"><use href="icons.svg#i-${name}"/></svg>`;

function button(n, act, glyph, key, onclick, cls = 'btn-icon btn-sm act') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.dataset.act = act;
  if (cls.includes('act')) b.innerHTML = icon(glyph); else b.textContent = glyph;
  b.title = b.ariaLabel = `${t(key)}: ${n.title}`;
  b.addEventListener('click', onclick);
  return b;
}

function startEdit(n, mode) { edit = { id: n.id, mode }; refocus = { id: n.id, act: mode }; render(); }

const siteName = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };

function titleCell(n) {
  if (edit?.id === n.id && edit.mode === 'rename') {
    const input = document.createElement('input');
    input.className = 'field field-sm rename';
    input.value = n.title;
    input.maxLength = 200;
    input.ariaLabel = t('bookmarks.nameLabel');
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const title = input.value.trim();
      refocus = { id: n.id, act: 'rename' };
      if (save && title && title !== n.title) run(() => api.rename(n.id, title)); else { edit = null; render(); }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    queueMicrotask(() => { input.focus(); input.select(); });
    return input;
  }
  const folder = n.type === 'folder';
  const box = document.createElement(folder ? 'button' : 'a');
  box.className = 'open';
  const label = !folder && n.title === n.url ? siteName(n.url) : n.title;
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = label;
  const detail = document.createElement('small');
  box.append(logo(n, label), name, detail);
  if (folder) {
    box.type = 'button';
    box.dataset.act = 'enter';
    detail.textContent = String(total(n));
    box.addEventListener('click', () => enter(n.id));
  } else {
    box.href = n.url;
    box.title = n.url;
    detail.textContent = siteName(n.url);
    box.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(n.url); });
  }
  return box;
}

function logo(n, label) {
  const mark = document.createElement('span');
  mark.className = 'logo';
  mark.setAttribute('aria-hidden', 'true');
  if (n.type === 'folder') mark.innerHTML = icon('folder', 18);
  else if (n.icon) mark.append(Object.assign(document.createElement('img'), { src: n.icon, alt: '' }));
  else mark.textContent = label.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase() ?? '*';
  return mark;
}

const total = (n) => { let c = 0; walk(n.children ?? [], (x) => { if (x.type === 'bookmark') c++; }); return c; };
function enter(id) { current = id; edit = null; filter.value = ''; render(); }

function moveSelect(n) {
  const sel = document.createElement('select');
  sel.className = 'field field-sm';
  sel.ariaLabel = `${t('bookmarks.moveToLabel')}: ${n.title}`;
  const add = (value, label) => { const o = new Option(label, value); sel.add(o); };
  sel.add(new Option(t('bookmarks.root'), ''));
  const level = (nodes, depth) => nodes.forEach((f) => {
    if (f.type !== 'folder' || isInside(n, f.id)) return;
    add(f.id, '  '.repeat(depth) + f.title);
    level(f.children, depth + 1);
  });
  level(roots, 1);
  sel.value = find(n.id).parent?.id ?? '';
  sel.addEventListener('change', () => {
    const target = sel.value || null;
    move(n.id, target, (target ? find(target).node.children : roots).length);
  });
  sel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); edit = null; refocus = { id: n.id, act: 'moveTo' }; render(); } });
  queueMicrotask(() => sel.focus());
  return sel;
}

function actions(n, flat) {
  const box = document.createElement('span');
  box.className = 'acts';
  if (edit?.id === n.id && edit.mode === 'confirm') {
    const msg = document.createElement('span');
    msg.className = 'confirm';
    msg.setAttribute('role', 'alert');
    msg.textContent = t('bookmarks.confirmDelete', { n: countIn(n) });
    const yes = button(n, 'confirm', t('bookmarks.delete'), 'bookmarks.delete', () => run(() => api.remove(n.id)), 'btn-danger btn-sm');
    const no = button(n, 'cancel', t('bookmarks.cancel'), 'bookmarks.cancel', () => { edit = null; refocus = { id: n.id, act: 'delete' }; render(); }, 'btn-secondary btn-sm');
    box.append(msg, yes, no);
    queueMicrotask(() => no.focus());
    return box;
  }
  if (edit?.id === n.id && edit.mode === 'moveTo') { box.append(moveSelect(n)); return box; }
  const sibs = siblingsOf(n.id);
  const at = sibs.indexOf(n);
  const parentId = find(n.id).parent?.id ?? null;
  box.append(button(n, 'rename', 'edit', 'bookmarks.rename', () => startEdit(n, 'rename')));
  if (!flat) {
    const up = button(n, 'up', 'up', 'bookmarks.moveUp', () => { refocus = { id: n.id, act: 'up' }; move(n.id, parentId, at - 1); });
    const down = button(n, 'down', 'down', 'bookmarks.moveDown', () => { refocus = { id: n.id, act: 'down' }; move(n.id, parentId, at + 1); });
    up.disabled = at === 0;
    down.disabled = at === sibs.length - 1;
    box.append(up, down, button(n, 'moveTo', 'moveto', 'bookmarks.moveTo', () => startEdit(n, 'moveTo')));
  }
  const del = button(n, 'delete', 'close', n.type === 'folder' ? 'bookmarks.removeFolder' : 'bookmarks.remove', () => {
    if (n.type === 'folder' && countIn(n)) startEdit(n, 'confirm'); else run(() => api.remove(n.id));
  });
  del.title = del.ariaLabel = `${t(n.type === 'folder' ? 'bookmarks.removeFolder' : 'bookmarks.remove')}: ${n.title}`;
  box.append(del);
  return box;
}

function draggableRow(n, row) {
  row.draggable = !edit;
  row.addEventListener('dragstart', (e) => { if (edit) return e.preventDefault(); drag = n.id; row.classList.add('dragging'); if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.id); } });
  row.addEventListener('dragend', () => { drag = null; row.classList.remove('dragging'); clearMarks(); });
}

function dropTarget(row, at) {
  row.addEventListener('dragover', (e) => { const d = at(e); if (d) { e.preventDefault(); mark(row, d.where); } else clearMarks(); });
  row.addEventListener('drop', (e) => { const d = at(e); clearMarks(); if (d) { e.preventDefault(); const id = drag; drag = null; move(id, d.parentId, d.index); } });
}

function node(n, flat) {
  const li = document.createElement('li');
  li.dataset.id = n.id;
  const row = document.createElement('div');
  row.className = 'bm tn';
  if (!flat) {
    draggableRow(n, row);
    dropTarget(row, (e) => dropAt(n, row, e));
  }
  row.append(titleCell(n), actions(n, flat));
  li.append(row);
  return li;
}

function folderEntry(n, level) {
  const li = document.createElement('li');
  li.setAttribute('role', 'treeitem');
  li.setAttribute('aria-level', level);
  const id = n?.id ?? null;
  li.dataset.folder = id ?? '';
  li.setAttribute('aria-selected', String(current === id));
  const row = document.createElement('div');
  row.className = 'folder';
  row.classList.add(`level-${Math.min(level, 5)}`);
  const inside = (n ? n.children : roots).filter((c) => c.type === 'folder');
  const twisty = document.createElement('button');
  twisty.type = 'button';
  twisty.className = 'btn-icon btn-sm twisty';
  twisty.dataset.act = 'toggle';
  if (n && inside.length) {
    const closed = collapsed.has(n.id);
    li.setAttribute('aria-expanded', String(!closed));
    twisty.innerHTML = icon(closed ? 'right' : 'down', 14);
    twisty.title = twisty.ariaLabel = `${t(closed ? 'bookmarks.expand' : 'bookmarks.collapse')}: ${n.title}`;
    twisty.addEventListener('click', () => { closed ? collapsed.delete(n.id) : collapsed.add(n.id); refocus = { folder: n.id, act: 'toggle' }; render(); });
  } else { twisty.disabled = true; twisty.classList.add('blank'); twisty.setAttribute('aria-hidden', 'true'); }
  const choose = document.createElement('button');
  choose.type = 'button';
  choose.className = 'choose';
  choose.dataset.act = 'choose';
  const name = Object.assign(document.createElement('span'), { className: 'name', textContent: n ? n.title : t('page.bookmarks.title') });
  const count = Object.assign(document.createElement('small'), { textContent: String(total(n ?? { children: roots })) });
  const mark_ = document.createElement('span');
  mark_.className = 'ico';
  mark_.innerHTML = icon(n ? 'folder' : 'star', 16);
  choose.append(mark_, name, count);
  choose.addEventListener('click', () => { refocus = { folder: id ?? '', act: 'choose' }; enter(id); });
  row.append(twisty, choose);
  if (n) draggableRow(n, row);
  dropTarget(row, () => dropInto(n));
  li.append(row);
  return li;
}

function folderEntries(nodes, level) {
  return nodes.filter((n) => n.type === 'folder').flatMap((n) => [folderEntry(n, level), ...(collapsed.has(n.id) ? [] : folderEntries(n.children, level + 1))]);
}

function dropInto(target) {
  if (!drag || drag === target?.id) return null;
  const dragged = find(drag)?.node;
  if (!dragged || (target && isInside(dragged, target.id))) return null;
  const inside = (target?.children ?? roots).filter((s) => s.id !== drag);
  return { where: 'into', parentId: target?.id ?? null, index: inside.length };
}

function dropAt(n, row, e) {
  if (!drag || drag === n.id || filter.value.trim()) return null;
  const dragged = find(drag)?.node;
  if (!dragged) return null;
  const r = row.getBoundingClientRect();
  const y = (e.clientY - r.top) / (r.height || 1);
  const into = n.type === 'folder' && y > 0.25 && y < 0.75;
  const where = into ? 'into' : y < 0.5 ? 'before' : 'after';
  const parent = into ? n : find(n.id).parent;
  if (parent && isInside(dragged, parent.id)) return null;
  const parentId = parent?.id ?? null;
  const sibs = (parent?.children ?? roots).filter((s) => s.id !== drag);
  const index = into ? sibs.length : sibs.indexOf(n) + (where === 'after' ? 1 : 0);
  return { where, parentId, index };
}
const mark = (row, where) => { clearMarks(); row.classList.add('drop-' + where); };
const clearMarks = () => document.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((r) => r.classList.remove('drop-before', 'drop-after', 'drop-into'));

function render() {
  const f = document.activeElement;
  if (!refocus && f?.dataset.act) {
    if (list.contains(f)) refocus = { id: f.closest('li').dataset.id, act: f.dataset.act };
    else if (side.contains(f)) refocus = { folder: f.closest('li').dataset.folder, act: f.dataset.act };
  }
  if (current && find(current)?.node.type !== 'folder') current = null;
  const q = filter.value.trim().toLowerCase();
  let items;
  if (q) {
    items = [];
    walk(roots, (n) => { if (n.type === 'bookmark' && (n.title.toLowerCase().includes(q) || n.url.toLowerCase().includes(q))) items.push(n); });
  } else items = current ? find(current).node.children : roots;
  heading.textContent = current ? find(current).node.title : t('page.bookmarks.title');
  heading.hidden = Boolean(q) || !current;
  list.replaceChildren(...items.map((n) => node(n, Boolean(q))));
  list.hidden = !items.length;
  side.replaceChildren(folderEntry(null, 1), ...folderEntries(roots, 2));
  empty.textContent = q ? t('bookmarks.noResults') : t('bookmarks.empty');
  empty.hidden = items.length > 0;
  if (refocus) {
    const scope = refocus.folder === undefined ? list.querySelector(`[data-id="${refocus.id}"]`) : side.querySelector(`[data-folder="${refocus.folder}"]`);
    scope?.querySelector(`[data-act="${refocus.act}"]:not(:disabled)`)?.focus();
    refocus = null;
  }
}

async function load() {
  roots = await api.tree();
  render();
}

document.getElementById('new-folder').addEventListener('click', async () => {
  errorBox.textContent = '';
  filter.value = '';
  try {
    const f = await api.addFolder(t('bookmarks.newFolderName'), current);
    edit = { id: f.id, mode: 'rename' };
    roots = await api.tree();
    render();
  } catch { fail(); }
});
async function transfer(call, done) {
  errorBox.textContent = resultBox.textContent = '';
  let r;
  try { r = await call(); } catch { r = { status: 'error' }; }
  if (r.status === 'ok') resultBox.textContent = done(r);
  else if (r.status !== 'canceled') errorBox.textContent = t(r.status === 'invalid' ? 'bookmarks.importInvalid' : 'bookmarks.exportFailed');
  await load();
}
document.getElementById('import').addEventListener('click', () => transfer(api.import, (r) => t('bookmarks.importResult', r)));
document.getElementById('export').addEventListener('click', () => transfer(api.export, () => t('bookmarks.exportDone')));
filter.addEventListener('input', render);
api.onChange(() => { if (!edit && !drag) load(); });
window.i18nReady.then(load);
window.onLanguage(render);
