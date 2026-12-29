// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
window.createConsole = ({ api, el, toolbar, changed }) => {
  const $ = (id) => document.getElementById(id);
  const CAP = 500;
  const HISTORY = 50;
  const ICON = { error: 'error', warn: 'warn', log: 'log', info: 'log', input: 'log' };
  const KNOWN = { '@stopped': 'devtools.con.stopped', '@unreadable': 'devtools.con.unreadable' };
  const FILTERS = {
    all: () => true,
    error: (e) => e.level === 'error',
    warn: (e) => e.level === 'warn',
    log: (e) => e.level === 'log' || e.level === 'info' || e.level === 'input',
  };
  const list = $('con-list');
  const state = { filter: 'all', entries: [], rows: new Map(), stick: true };
  const past = { items: [], at: 0, draft: '' };

  const timeText = (at) => (at ? new Date(at).toLocaleTimeString(document.documentElement.lang, { hour12: false }) : '');

  const makeRow = (e) => {
    const row = el('div', `con-row ${e.level}`);
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('width', '14');
    icon.setAttribute('height', '14');
    icon.setAttribute('role', 'img');
    icon.dataset.level = ICON[e.level] || 'log';
    icon.setAttribute('aria-label', window.t(`devtools.con.level.${icon.dataset.level}`));
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `../theme/icons.svg#i-${icon.dataset.level}`);
    icon.append(use);
    row.append(icon);
    el('span', 'con-text', row).textContent = e.level === 'input' ? `> ${e.text}` : KNOWN[e.text] ? window.t(KNOWN[e.text]) : e.text;
    const source = el('span', 'con-src', row);
    source.textContent = e.source ? `${e.source}:${e.line}` : '';
    source.title = source.textContent;
    el('time', 'con-time', row).textContent = timeText(e.at);
    return row;
  };

  const sync = () => {
    const live = new Set(state.entries.map((e) => e.id));
    for (const [id, row] of state.rows) {
      if (live.has(id)) continue;
      row.remove();
      state.rows.delete(id);
    }
    const fresh = document.createDocumentFragment();
    let shown = 0;
    for (const e of state.entries) {
      let row = state.rows.get(e.id);
      if (!row) {
        row = makeRow(e);
        state.rows.set(e.id, row);
        fresh.append(row);
      }
      row.hidden = !FILTERS[state.filter](e);
      if (!row.hidden) shown += 1;
    }
    $('con-rows').append(fresh);
    const total = state.entries.length;
    list.hidden = total === 0;
    $('con-nomatch').hidden = total === 0 || shown > 0;
    $('con-cap').hidden = total < CAP;
    if (total >= CAP) $('con-cap').textContent = window.t('devtools.con.cap', { cap: CAP });
    $('con-count').textContent = total ? window.t('devtools.con.count', { shown, total }) : '';
    if (state.stick) list.scrollTop = list.scrollHeight;
  };

  const paintLabels = () => {
    for (const icon of list.querySelectorAll('svg')) icon.setAttribute('aria-label', window.t(`devtools.con.level.${icon.dataset.level}`));
  };

  const mark = toolbar($('con-filters'), (name) => {
    state.filter = name;
    mark(name);
    sync();
  });

  const evaluate = (expression) => {
    if (past.items.at(-1) !== expression) past.items.push(expression);
    if (past.items.length > HISTORY) past.items.shift();
    past.at = past.items.length;
    past.draft = '';
    api.evaluate(expression).catch(() => {});
  };

  const input = $('con-input');
  $('con-eval').addEventListener('submit', (e) => {
    e.preventDefault();
    const expression = input.value.trim();
    if (!expression) return;
    input.value = '';
    evaluate(expression);
  });
  input.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      past.at = past.items.length;
      return;
    }
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const to = past.at + step;
    if (to < 0 || to > past.items.length) return;
    if (past.at === past.items.length) past.draft = input.value;
    past.at = to;
    input.value = to === past.items.length ? past.draft : past.items[to];
  });

  list.addEventListener('scroll', () => {
    state.stick = list.scrollTop + list.clientHeight >= list.scrollHeight - 8;
  });
  $('con-clear').addEventListener('click', () => {
    state.entries = [];
    state.stick = true;
    sync();
    api.clear('console').catch(() => {});
    changed();
  });

  return {
    size: () => state.entries.length,
    set(entries) {
      state.entries = entries.slice(-CAP);
      sync();
    },
    add(entries) {
      const last = state.entries.at(-1)?.id ?? 0;
      state.entries.push(...entries.filter((e) => e.id > last));
      if (state.entries.length > CAP) state.entries.splice(0, state.entries.length - CAP);
      sync();
    },
    repaint() {
      paintLabels();
      sync();
    },
    reveal() {
      if (state.stick) list.scrollTop = list.scrollHeight;
    },
  };
};
