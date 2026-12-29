// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
document.getElementById('search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('q').value.trim();
  if (q) window.guppyInternal.openUrl(q);
});

const DOCK = 8;
const favs = document.getElementById('favorites');
const siteName = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };
const star = '<svg width="20" height="20" aria-hidden="true"><use href="icons.svg#i-star"/></svg>';

let known = [];
let chosen = null;
let editing = false;
let changing = null;

const bookmarksOf = (nodes) => [...nodes.filter((n) => n.type !== 'folder'), ...nodes.filter((n) => n.type === 'folder').flatMap((n) => bookmarksOf(n.children))];
const labelOf = (n) => (!n.title || n.title === n.url ? siteName(n.url) : n.title);
const shown = () => chosen ?? known.slice(0, DOCK);

let pull = null;

const slotAt = (x, y) => document.elementFromPoint(x, y)?.closest('.fav[data-index]');
const clearDrop = () => favs.querySelectorAll('.drop, .dragging').forEach((el) => el.classList.remove('drop', 'dragging'));

function moveSite(sites, from, to) {
  if (to < 0 || to >= sites.length || to === from) return;
  const next = [...sites];
  next.splice(to, 0, ...next.splice(from, 1));
  save(next, to);
}

function draggable(el, index, sites) {
  el.tabIndex = 0;
  el.dataset.index = index;
  el.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step || e.target !== el) return;
    e.preventDefault();
    moveSite(sites, index, index + step);
  });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    pull = { x: e.clientX, y: e.clientY, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!pull) return;
    pull.moved ||= Math.hypot(e.clientX - pull.x, e.clientY - pull.y) > 6;
    if (!pull.moved) return;
    clearDrop();
    el.classList.add('dragging');
    const over = slotAt(e.clientX, e.clientY);
    if (over && over !== el) over.classList.add('drop');
  });
  el.addEventListener('pointerup', (e) => {
    const over = pull?.moved ? slotAt(e.clientX, e.clientY) : null;
    pull = null;
    clearDrop();
    if (over) moveSite(sites, index, Number(over.dataset.index));
  });
  el.addEventListener('pointercancel', () => { pull = null; clearDrop(); });
}

const retitle = (id, key) => {
  const el = document.getElementById(id);
  el.dataset.i18n = key;
  el.textContent = window.t(key);
};

function openForm(index) {
  const site = index === null ? null : shown()[index];
  changing = index;
  document.getElementById('add-url').value = site?.url ?? '';
  document.getElementById('add-name').value = site && site.title !== site.url ? site.title : '';
  document.getElementById('add-error').textContent = '';
  retitle('add-title', site ? 'home.dock.change' : 'home.dock.add');
  retitle('add-confirm', site ? 'home.dock.save' : 'home.dock.confirm');
  document.getElementById('panel-add').showPopover();
  document.getElementById('add-url').focus();
}

function tile(n, index, sites) {
  const label = labelOf(n);
  const a = document.createElement(editing ? 'div' : 'a');
  a.className = 'list-row fav';
  const ico = document.createElement('div');
  ico.className = 'ico';
  const letter = label.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase();
  if (n.icon) ico.append(Object.assign(document.createElement('img'), { src: n.icon, alt: '', draggable: false }));
  else if (letter) ico.textContent = letter;
  else ico.innerHTML = star;
  const name = document.createElement('div');
  name.className = 't';
  name.textContent = label;
  a.append(ico, name);
  if (!editing) {
    a.href = n.url;
    a.title = n.url;
    a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(n.url); });
    return a;
  }
  draggable(a, index, sites);
  a.title = window.t('home.dock.hint');
  const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'fav-remove', textContent: '\u00d7' });
  remove.dataset.act = 'remove';
  remove.title = remove.ariaLabel = `${window.t('home.dock.remove')}: ${label}`;
  remove.addEventListener('click', () => save(sites.filter((_, i) => i !== index), Math.max(0, index - 1)));
  const change = Object.assign(document.createElement('button'), { type: 'button', className: 'fav-change' });
  change.dataset.act = 'change';
  change.innerHTML = '<svg width="11" height="11" aria-hidden="true"><use href="icons.svg#i-edit"/></svg>';
  change.title = change.ariaLabel = `${window.t('home.dock.change')}: ${label}`;
  change.addEventListener('click', () => openForm(index));
  a.append(change, remove);
  return a;
}

function renderDock() {
  const sites = shown();
  const tiles = sites.map(tile);
  if (editing && sites.length < DOCK) {
    const add = Object.assign(document.createElement('button'), { type: 'button', className: 'list-row fav fav-add' });
    add.addEventListener('click', () => openForm(null));
    const plus = Object.assign(document.createElement('div'), { className: 'ico', textContent: '+' });
    add.append(plus, Object.assign(document.createElement('div'), { className: 't', textContent: window.t('home.dock.confirm') }));
    tiles.push(add);
  }
  if (!tiles.length) tiles.push(Object.assign(document.createElement('p'), { className: 'empty muted', textContent: window.t('home.empty') }));
  favs.replaceChildren(...tiles);
  const toggle = document.getElementById('dock-edit');
  toggle.title = toggle.ariaLabel = window.t(editing ? 'home.dock.done' : 'home.dock.edit');
  favs.classList.toggle('editing', editing);
  toggle.setAttribute('aria-pressed', String(editing));
  document.getElementById('dock-auto').hidden = !editing || !chosen;
}

async function save(sites, focus) {
  await window.guppyInternal.dock.set(sites && sites.map(({ title, url }) => ({ title, url })));
  await loadDock();
  if (focus !== undefined) favs.children[focus]?.focus();
}

async function loadDock() {
  const [nodes, own] = await Promise.all([window.guppyInternal.bookmarks.tree(), window.guppyInternal.dock.get().catch(() => null)]);
  known = bookmarksOf(nodes);
  chosen = own;
  document.getElementById('known').replaceChildren(...known.map((n) => Object.assign(document.createElement('option'), { value: n.url, label: labelOf(n) })));
  renderDock();
}

document.getElementById('dock-edit').innerHTML = '<svg width="16" height="16" aria-hidden="true"><use href="icons.svg#i-edit"/></svg>';
document.getElementById('dock-edit').addEventListener('click', () => { editing = !editing; renderDock(); });
document.getElementById('dock-auto').addEventListener('click', () => save(null));
document.getElementById('panel-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const field = document.getElementById('add-url');
  const error = document.getElementById('add-error');
  const typed = field.value.trim();
  const url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(url) || !new URL(url).hostname.includes('.')) { error.textContent = window.t('home.dock.invalid'); return; }
  const title = document.getElementById('add-name').value.trim() || known.find((n) => n.url === url)?.title || '';
  error.textContent = '';
  e.target.hidePopover();
  e.target.reset();
  const sites = [...shown()];
  const at = changing ?? sites.length;
  sites[at] = { title, url };
  await save(sites, at);
});
window.i18nReady.then(() => { loadDock(); window.onLanguage(renderDock); });

function tick() {
  const now = new Date();
  const locale = document.documentElement.lang || undefined;
  document.getElementById('clock').textContent = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(now);
  document.getElementById('today').textContent = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
}
tick();
setInterval(tick, 1000);
window.i18nReady.then(() => { tick(); window.onLanguage(tick); });

const api = window.guppyInternal;
const $ = (id) => document.getElementById(id);
const lang = () => document.documentElement.lang;
const num = (n, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(n);
const size = (bytes, rough = false) => {
  let v = Number.isFinite(bytes) ? bytes : 0;
  let i = 0;
  while (v >= (i > 1 ? 1023.95 : 1023.5) && i < 3) { v /= 1024; i++; }
  if (rough && v >= 10) v = Math.round(v / 10 ** (Math.floor(Math.log10(v)) - 1)) * 10 ** (Math.floor(Math.log10(v)) - 1);
  return `${num(v, i > 1 ? 1 : 0)} ${window.t('home.units').split(',')[i]}`;
};

let scope = 'total';
let blocker = null;
function showBlocker() {
  if (!blocker) return;
  const part = blocker[scope];
  $('blk-count').textContent = num(part.blocked);
  $('chip-blocker').textContent = num(blocker.total.blocked);
  $('blk-bytes').textContent = `≈ ${size(part.savedBytes, true)}`;
  for (const id of ['total', 'session']) $(`scope-${id}`).setAttribute('aria-pressed', String(scope === id));
}
for (const id of ['total', 'session']) $(`scope-${id}`).addEventListener('click', () => { scope = id; showBlocker(); });

let memory = null;
function showMemory() {
  if (!memory) return;
  $('mem-total').textContent = `${memory.approximate ? '≈ ' : ''}${size(memory.total)}`;
  $('chip-memory').textContent = size(memory.total);
  const top = Math.max(1, ...memory.tabs.map((x) => x.bytes));
  const rows = memory.tabs.map((x) => {
    const li = document.createElement('li');
    li.className = x.active ? 'active' : '';
    if (x.active) li.setAttribute('aria-current', 'true');
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = x.title || x.url;
    t.title = x.url;
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = x.discarded ? window.t('home.memory.asleep') : size(x.bytes);
    const bar = document.createElement('progress');
    bar.max = top;
    bar.value = x.bytes;
    bar.setAttribute('aria-hidden', 'true');
    li.append(t, n, bar);
    return li;
  });
  $('mem-list').replaceChildren(...rows);
}

let busy = false;
async function refresh() {
  if (document.hidden || busy) return;
  busy = true;
  try {
    const [b, m] = await Promise.allSettled([api.dashboard.blocker(), api.dashboard.memory()]);
    if (b.status === 'fulfilled') blocker = b.value;
    if (m.status === 'fulfilled') memory = m.value;
    showBlocker();
    showMemory();
  } finally {
    busy = false;
  }
}
const said = new Map();
function say(el, key, vars) {
  said.set(el, key && [key, vars]);
  el.textContent = key ? window.t(key, vars) : '';
}
window.i18nReady.then(() => { refresh(); window.onLanguage(() => { showBlocker(); showMemory(); said.forEach((v, el) => { if (v) el.textContent = window.t(v[0], v[1]); }); }); });
setInterval(refresh, 3000);
document.addEventListener('visibilitychange', refresh);

$('sleep-all').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  say($('sleep-status'));
  try {
    const n = await api.dashboard.sleepAll();
    say($('sleep-status'), n === 0 ? 'home.memory.slept.none' : n === 1 ? 'home.memory.slept.one' : 'home.memory.slept.other', { n });
  } catch {
    say($('sleep-status'), 'home.memory.failed');
  }
  button.disabled = false;
  refresh();
});

const note = $('note');
const noteState = $('note-state');
let dirty = false;
let timer = 0;
async function saveNote() {
  clearTimeout(timer);
  if (!dirty) return;
  const text = note.value;
  dirty = false;
  try {
    await api.notes.set(text);
    if (!dirty) say(noteState, 'home.notes.saved');
  } catch {
    dirty = true;
    say(noteState, 'home.notes.failed');
  }
}
note.addEventListener('input', () => {
  dirty = true;
  say(noteState);
  clearTimeout(timer);
  timer = setTimeout(saveNote, 500);
});
window.addEventListener('pagehide', saveNote);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNote(); });
const loadNote = () => api.notes.get().then((text) => {
  if (!dirty && note.value !== text) note.value = text;
  note.disabled = false;
}, () => { window.i18nReady.then(() => { say(noteState, 'home.notes.loadfailed'); }); });
loadNote();
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dirty && !note.disabled) loadNote(); });
