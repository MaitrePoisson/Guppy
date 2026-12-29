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

function tile(n) {
  const label = n.title === n.url ? siteName(n.url) : n.title;
  const a = document.createElement('a');
  a.className = 'list-row fav';
  a.href = n.url;
  a.title = n.url;
  const ico = document.createElement('div');
  ico.className = 'ico';
  const letter = label.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase();
  if (n.icon) ico.append(Object.assign(document.createElement('img'), { src: n.icon, alt: '' }));
  else if (letter) ico.textContent = letter;
  else ico.innerHTML = star;
  const name = document.createElement('div');
  name.className = 't';
  name.textContent = label;
  a.append(ico, name);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.openUrl(n.url); });
  return a;
}

const bookmarksOf = (nodes) => [...nodes.filter((n) => n.type !== 'folder'), ...nodes.filter((n) => n.type === 'folder').flatMap((n) => bookmarksOf(n.children))];

window.guppyInternal.bookmarks.tree().then((nodes) => {
  const found = bookmarksOf(nodes).slice(0, DOCK);
  if (found.length) favs.replaceChildren(...found.map(tile));
});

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
