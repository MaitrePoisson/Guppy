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
    const letter = (b.title || '').match(/[\p{L}\p{N}]/u);
    if (letter) ico.textContent = letter[0].toUpperCase();
    else ico.innerHTML = '<svg width="20" height="20" aria-hidden="true"><use href="icons.svg#i-star"/></svg>';
    const t = document.createElement('div');
    t.className = 't';
    t.textContent = b.title;
    a.append(ico, t);
    a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(b.url); });
    return a;
  }));
});

const api = window.guppyInternal;
const $ = (id) => document.getElementById(id);
const lang = () => document.documentElement.lang;
const num = (n, digits = 0) => new Intl.NumberFormat(lang(), { maximumFractionDigits: digits }).format(n);
const size = (bytes) => {
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < 3) { v /= 1024; i++; }
  return `${num(v, i > 1 ? 1 : 0)} ${window.t('home.units').split(',')[i]}`;
};

let scope = 'total';
let blocker = null;
function showBlocker() {
  if (!blocker) return;
  const part = blocker[scope];
  $('blk-count').textContent = num(part.blocked);
  $('blk-bytes').textContent = `≈ ${size(part.savedBytes)}`;
  for (const id of ['total', 'session']) $(`scope-${id}`).setAttribute('aria-pressed', String(scope === id));
}
for (const id of ['total', 'session']) $(`scope-${id}`).addEventListener('click', () => { scope = id; showBlocker(); });

let memory = null;
function showMemory() {
  if (!memory) return;
  $('mem-total').textContent = `${memory.approximate ? '≈ ' : ''}${size(memory.total)}`;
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
window.i18nReady.then(() => { refresh(); window.onLanguage(() => { showBlocker(); showMemory(); }); });
setInterval(refresh, 3000);
document.addEventListener('visibilitychange', refresh);

$('sleep-all').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  $('sleep-status').textContent = '';
  try {
    const n = await api.dashboard.sleepAll();
    $('sleep-status').textContent = window.t(n === 0 ? 'home.memory.slept.none' : n === 1 ? 'home.memory.slept.one' : 'home.memory.slept.other', { n });
  } catch {
    $('sleep-status').textContent = window.t('home.memory.failed');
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
    if (!dirty) noteState.textContent = window.t('home.notes.saved');
  } catch {
    dirty = true;
    noteState.textContent = window.t('home.notes.failed');
  }
}
note.addEventListener('input', () => {
  dirty = true;
  noteState.textContent = '';
  clearTimeout(timer);
  timer = setTimeout(saveNote, 500);
});
window.addEventListener('pagehide', saveNote);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNote(); });
api.notes.get().then((text) => {
  note.value = text;
  note.disabled = false;
}, () => { window.i18nReady.then(() => { noteState.textContent = window.t('home.notes.failed'); }); });
