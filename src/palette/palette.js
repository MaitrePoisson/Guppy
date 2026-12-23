// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const q = document.getElementById('q');
const list = document.getElementById('list');
const empty = document.getElementById('empty');
const palette = window.guppyPalette;
let sent = 0;
let rows = [];
let picks = [];
let pending = Promise.resolve();
let current = -1;
let done = false;
let confirming = false;
const confirm = document.getElementById('confirm');

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const choose = (index) => {
  if (!rows.length) return;
  current = (index + rows.length) % rows.length;
  rows.forEach((row, i) => row.setAttribute('aria-selected', String(i === current)));
  q.setAttribute('aria-activedescendant', rows[current].id);
  rows[current].scrollIntoView({ block: 'nearest' });
};

const unconfirm = () => {
  confirming = false;
  confirm.hidden = true;
  list.hidden = false;
  document.getElementById('confirm-text').textContent = '';
};

const render = ({ groups }) => {
  unconfirm();
  list.replaceChildren();
  rows = [];
  picks = [];
  const bestRank = [];
  for (const group of groups) {
    if (!group.items.length) continue;
    const box = el('div', 'group');
    const title = el('div', 'group-title', window.t(`palette.group.${group.kind}`));
    title.id = `g-${group.kind}`;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-labelledby', title.id);
    box.append(title);
    for (const item of group.items) {
      const row = el('div', 'row');
      row.id = `o-${group.kind}-${item.id}`;
      row.setAttribute('role', 'option');
      row.dataset.active = String(item.active);
      row.append(el('span', 'title', item.title), el('span', 'sub', item.subtitle));
      row.addEventListener('mousemove', () => choose(rows.indexOf(row)));
      row.addEventListener('click', (e) => { choose(rows.indexOf(row)); validate(e.ctrlKey || e.metaKey); });
      rows.push(row);
      picks.push({ kind: group.kind, id: item.id });
      bestRank.push(item.rank);
      box.append(row);
    }
    list.append(box);
  }
  empty.textContent = rows.length ? '' : window.t('palette.empty');
  q.setAttribute('aria-expanded', String(rows.length > 0));
  q.setAttribute('aria-activedescendant', '');
  current = -1;
  choose(Math.max(0, bestRank.indexOf(Math.max(...bestRank))));
};

const askClear = () => {
  confirming = true;
  rows = [];
  picks = [];
  current = -1;
  list.replaceChildren();
  list.hidden = true;
  q.setAttribute('aria-expanded', 'false');
  empty.textContent = '';
  document.getElementById('confirm-button').textContent = window.t('palette.cache.button');
  document.getElementById('confirm-text').textContent = window.t('palette.cache.confirm');
  confirm.hidden = false;
};

const clearCache = async () => {
  if (!confirming) return;
  unconfirm();
  try {
    await palette.run('action', 'clear-cache', false, true);
    finish(window.t('palette.cache.done'));
  } catch {
    finish(window.t('palette.cache.failed'));
  }
};

const cancelClear = () => { unconfirm(); q.focus(); run(); };

const finish = (message) => {
  done = true;
  list.replaceChildren();
  rows = [];
  picks = [];
  q.setAttribute('aria-expanded', 'false');
  empty.textContent = message;
  setTimeout(() => palette.close(), 1200);
};

const validate = async (newTab) => {
  await pending;
  const pick = picks[current];
  if (!pick) return;
  if (pick.kind === 'action' && pick.id === 'clear-cache') { askClear(); return; }
  try {
    const out = await palette.run(pick.kind, pick.id, newTab);
    if (typeof out === 'number') finish(window.t(out === 0 ? 'palette.slept.none' : out === 1 ? 'palette.slept.one' : 'palette.slept.other', { n: out }));
    else if (typeof out === 'string') finish(window.t(`palette.theme.${out}`));
  } catch {
    run();
  }
};

const query = async () => {
  const seq = ++sent;
  await window.i18nReady;
  const answer = await palette.query(q.value, seq);
  if (answer.seq === sent && !done) render(answer);
};

const run = () => { pending = query(); return pending; };

const select = () => { q.focus(); q.select(); run(); };

q.addEventListener('input', () => { if (confirming) unconfirm(); if (!done) run(); });
document.getElementById('confirm-button').addEventListener('click', clearCache);
window.onLanguage(run);
document.addEventListener('keydown', (e) => {
  if (done) { e.preventDefault(); palette.close(); }
  else if (e.key === 'Escape') { e.preventDefault(); if (confirming) cancelClear(); else palette.close(); }
  else if (confirming) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); clearCache(); } else if (e.key.startsWith('Arrow')) e.preventDefault(); }
  else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); validate(e.ctrlKey || e.metaKey); }
  else if (e.key === 'Tab') e.preventDefault();
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); choose(current + (e.key === 'ArrowDown' ? 1 : -1)); }
});
const listeners = [palette.onFocus(select)];
Promise.all(listeners.map((off) => off.ready)).then(() => window.__TAURI__.core.invoke('palette_ready'));
