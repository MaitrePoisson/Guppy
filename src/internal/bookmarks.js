// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const list = document.getElementById('list');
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
  const box = document.createElement(n.type === 'folder' ? 'span' : 'a');
  box.className = 'open';
  const name = document.createElement('span');
  name.textContent = n.title;
  box.append(name);
  if (n.type === 'bookmark') {
    box.href = n.url;
    box.title = n.url;
    const u = document.createElement('small');
    u.textContent = n.url;
    box.append(u);
    box.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(n.url); });
  }
  return box;
}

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

function node(n, level, flat) {
  const li = document.createElement('li');
  li.setAttribute('role', flat ? 'listitem' : 'treeitem');
  li.dataset.id = n.id;
  const row = document.createElement('div');
  row.className = 'bm tn list-row';
  row.style.paddingLeft = `${6 + (level - 1) * 20}px`;
  const folder = n.type === 'folder';
  if (!flat) {
    li.setAttribute('aria-level', level);
    if (folder) li.setAttribute('aria-expanded', String(!collapsed.has(n.id)));
    const t1 = document.createElement('button');
    t1.type = 'button';
    t1.className = 'btn-icon btn-sm twisty';
    t1.dataset.act = 'toggle';
    if (folder) {
      t1.innerHTML = icon(collapsed.has(n.id) ? 'right' : 'down', 14);
      t1.title = t1.ariaLabel = `${t(collapsed.has(n.id) ? 'bookmarks.expand' : 'bookmarks.collapse')}: ${n.title}`;
      t1.addEventListener('click', () => { collapsed.has(n.id) ? collapsed.delete(n.id) : collapsed.add(n.id); refocus = { id: n.id, act: 'toggle' }; render(); });
    } else { t1.disabled = true; t1.classList.add('blank'); t1.setAttribute('aria-hidden', 'true'); }
    row.append(t1);
    row.draggable = !edit;
    row.addEventListener('dragstart', (e) => { if (edit) return e.preventDefault(); drag = n.id; row.classList.add('dragging'); if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', n.id); } });
    row.addEventListener('dragend', () => { drag = null; clearMarks(); });
    row.addEventListener('dragover', (e) => { const d = dropAt(n, row, e); if (d) { e.preventDefault(); mark(row, d.where); } else clearMarks(); });
    row.addEventListener('drop', (e) => { const d = dropAt(n, row, e); clearMarks(); if (d) { e.preventDefault(); const id = drag; drag = null; move(id, d.parentId, d.index); } });
  }
  if (folder) { const ic = document.createElement('span'); ic.className = 'ico'; ic.setAttribute('aria-hidden', 'true'); ic.innerHTML = icon('folder', 16); row.append(ic); }
  row.append(titleCell(n), actions(n, flat));
  li.append(row);
  if (folder && !flat) {
    const group = document.createElement('ul');
    group.className = 'bm-list';
    group.setAttribute('role', 'group');
    group.hidden = collapsed.has(n.id);
    group.append(...n.children.map((c) => node(c, level + 1, false)));
    li.append(group);
  }
  return li;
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
const clearMarks = () => list.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((r) => r.classList.remove('drop-before', 'drop-after', 'drop-into'));

function render() {
  const f = document.activeElement;
  if (!refocus && list.contains(f) && f.dataset.act) refocus = { id: f.closest('li').dataset.id, act: f.dataset.act };
  const q = filter.value.trim().toLowerCase();
  let items;
  if (q) {
    items = [];
    walk(roots, (n) => { if (n.type === 'bookmark' && (n.title.toLowerCase().includes(q) || n.url.toLowerCase().includes(q))) items.push(n); });
    list.setAttribute('role', 'list');
    list.replaceChildren(...items.map((n) => node(n, 1, true)));
  } else {
    items = roots;
    list.setAttribute('role', 'tree');
    list.replaceChildren(...roots.map((n) => node(n, 1, false)));
  }
  empty.textContent = q ? t('bookmarks.noResults') : t('bookmarks.empty');
  empty.hidden = items.length > 0;
  if (refocus) {
    list.querySelector(`[data-id="${refocus.id}"] [data-act="${refocus.act}"]:not(:disabled)`)?.focus();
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
    const f = await api.addFolder(t('bookmarks.newFolderName'), null);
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
