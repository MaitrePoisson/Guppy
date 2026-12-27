// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
const api = window.guppyDevtools;
const $ = (id) => document.getElementById(id);
const VIEWS = ['network', 'console', 'budget'];
const REFUSED = {
  internal: 'devtools.refused.internal',
  sleeping: 'devtools.refused.sleeping',
  crashed: 'devtools.refused.crashed',
};
const DOCK_LABEL = { bottom: 'devtools.dock.right', right: 'devtools.dock.bottom' };
const tabs = VIEWS.map((name) => $(`tab-${name}`));
const NET_CAP = 500;
const COLUMNS = ['method', 'url', 'status', 'kind', 'size', 'time', 'adblock', 'action'];
const FILTERS = {
  all: () => true,
  blocked: (e) => e.blocked,
  errors: (e) => !e.blocked && ((e.status ?? 0) >= 400 || Boolean(e.error)),
  scripts: (e) => e.kind === 'script',
  xhr: (e) => e.kind === 'xhr',
};
const net = { filter: 'all', query: '', rows: new Map(), stick: true, ruled: new Map(), picked: 0, asked: 0 };
const RULE_TEXT = {
  'user.block': 'devtools.rule.user.block',
  'user.allow': 'devtools.rule.user.allow',
  'list.block': 'devtools.rule.list.block',
  'list.allow': 'devtools.rule.list.allow',
  site: 'devtools.rule.site',
  off: 'devtools.rule.off',
  none: 'devtools.rule.none',
};
const BY = { user: 'devtools.net.by.user', list: 'devtools.net.by.list' };
const scroller = $('net-table');
const model = { view: 'network', dock: 'bottom', size: 0, refused: null, network: new Map(), budget: null };
const grip = $('grip');
const STEP = 24;

const setCount = (name, n) => {
  const count = $(`tab-${name}`).querySelector('.count');
  count.hidden = n === 0;
  count.textContent = String(n);
};

const el = (tag, cls, parent) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (parent) parent.append(node);
  return node;
};

const sizeText = (bytes) => {
  if (bytes == null) return '—';
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < 3) { n /= 1024; i += 1; }
  return `${new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: i ? 1 : 0 }).format(n)} ${window.t('home.units').split(',')[i]}`;
};

const timeText = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 }).format(ms / 1000)} s`);

const matches = (e) => {
  if (!FILTERS[net.filter](e)) return false;
  const q = net.query;
  return !q || e.url.toLowerCase().includes(q) || e.domain.toLowerCase().includes(q);
};

const makeRow = () => {
  const row = el('div', 'net-grid net-row');
  row.setAttribute('role', 'row');
  row.tabIndex = 0;
  const cells = {};
  for (const name of COLUMNS) {
    cells[name] = el('span', `c c-${name}`, row);
    cells[name].setAttribute('role', 'cell');
  }
  const url = { scheme: el('span', 'scheme', cells.url), host: el('b', '', cells.url), path: el('span', 'path', cells.url) };
  const badge = el('span', 'net-badge', cells.adblock);
  const button = el('button', 'btn btn-sm row-btn', cells.action);
  button.type = 'button';
  return { row, cells, url, badge, button, id: 0 };
};

const paint = (r, e) => {
  const at = e.domain ? e.url.indexOf(e.domain) : -1;
  const [scheme, host, path] = at < 0 ? ['', '', e.url] : [e.url.slice(0, at), e.domain, e.url.slice(at + e.domain.length)];
  r.url.scheme.textContent = scheme;
  r.url.host.textContent = host;
  r.url.path.textContent = path;
  r.cells.url.title = e.url;
  r.cells.method.textContent = e.method;
  r.cells.status.textContent = e.error ? window.t('devtools.net.failed') : e.status ?? (e.blocked ? '—' : '…');
  r.cells.status.title = e.error || '';
  r.cells.status.classList.toggle('bad', Boolean(e.error) || (e.status ?? 0) >= 400);
  r.cells.kind.textContent = window.t(`devtools.net.kind.${e.kind}`);
  r.cells.size.textContent = e.cached ? window.t('devtools.net.cached') : sizeText(e.size);
  r.cells.time.textContent = timeText(e.duration_ms);
  r.badge.textContent = window.t(e.blocked ? 'devtools.net.blocked' : 'devtools.net.allowed');
  r.badge.classList.toggle('blocked', e.blocked);
  r.badge.title = e.blocked && BY[e.rule] ? window.t(BY[e.rule]) : '';
  const stopped = net.ruled.has(e.domain) ? net.ruled.get(e.domain) : e.blocked;
  const label = window.t(stopped ? 'devtools.net.allow' : 'devtools.net.block');
  r.id = e.id;
  r.button.textContent = label;
  r.button.setAttribute('aria-label', `${label}: ${e.domain}`);
  r.button.dataset.act = stopped ? 'allow' : 'block';
  r.button.disabled = !e.domain;
  r.row.hidden = !matches(e);
};

const showRule = (said) => {
  const box = $('net-rule');
  const key = said.reason === 'user' || said.reason === 'list' ? `${said.reason}.${said.blocked ? 'block' : 'allow'}` : said.reason;
  box.textContent = window.t(RULE_TEXT[key] || RULE_TEXT.none, { rule: said.rule || '' });
  box.hidden = false;
};

const pick = (id) => {
  if (!id || net.picked === id) return Promise.resolve();
  net.picked = id;
  return explain(id);
};

const explain = (id) => {
  const ask = ++net.asked;
  return api.explain(id).then((said) => { if (net.asked === ask) showRule(said); }, () => {});
};

const setRule = (r) => {
  const entry = model.network.get(r.id);
  if (!entry?.domain) return;
  const action = r.button.dataset.act;
  api.domainRule(entry.domain, action).then(() => {
    net.ruled.set(entry.domain, action === 'block');
    net.picked = r.id;
    repaintAll();
    return explain(r.id);
  }, () => {});
};

const dropRow = (id) => {
  net.rows.get(id)?.row.remove();
  net.rows.delete(id);
  model.network.delete(id);
};

const refreshNetwork = () => {
  let shown = 0;
  for (const r of net.rows.values()) if (!r.row.hidden) shown += 1;
  const total = net.rows.size;
  scroller.hidden = total === 0;
  $('net-nomatch').hidden = total === 0 || shown > 0;
  $('net-count').textContent = total ? window.t('devtools.net.count', { shown, total }) : '';
  if (net.stick) scroller.scrollTop = scroller.scrollHeight;
};

const upsert = (entries) => {
  const fresh = document.createDocumentFragment();
  for (const entry of entries) {
    model.network.set(entry.id, entry);
    let r = net.rows.get(entry.id);
    if (!r) {
      r = makeRow();
      r.row.addEventListener('focusin', () => pick(r.id));
      r.row.addEventListener('click', () => pick(r.id));
      r.row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === r.row) explain(r.id); });
      r.button.addEventListener('click', () => setRule(r));
      net.rows.set(entry.id, r);
      fresh.append(r.row);
    }
    paint(r, entry);
  }
  $('net-rows').append(fresh);
  while (net.rows.size > NET_CAP) dropRow(net.rows.keys().next().value);
  refreshNetwork();
};

const repaintAll = () => {
  for (const [id, r] of net.rows) paint(r, model.network.get(id));
  refreshNetwork();
};

const toolbar = (box, pick) => {
  const buttons = [...box.querySelectorAll('.filter')];
  for (const b of buttons) b.addEventListener('click', () => pick(b.dataset.filter));
  box.addEventListener('keydown', (e) => {
    const at = buttons.indexOf(document.activeElement);
    const last = buttons.length - 1;
    const next = { ArrowRight: at >= last ? 0 : at + 1, ArrowLeft: at <= 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (at < 0 || next === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    for (const b of buttons) b.tabIndex = b === buttons[next] ? 0 : -1;
    buttons[next].focus();
  });
  return (name) => {
    for (const b of buttons) {
      b.setAttribute('aria-pressed', String(b.dataset.filter === name));
      b.tabIndex = b.dataset.filter === name ? 0 : -1;
    }
  };
};
const markNet = toolbar($('net-filters'), (name) => {
  net.filter = name;
  markNet(name);
  repaintAll();
});
const budget = window.createBudget({ el, sizeText });
const con = window.createConsole({ api, el, toolbar, changed: () => render() });

const clearNetwork = () => {
  model.network.clear();
  net.rows.clear();
  net.picked = 0;
  $('net-rule').hidden = true;
  $('net-rows').textContent = '';
  net.stick = true;
  api.clear('network').catch(() => {});
  render();
  refreshNetwork();
};

const render = () => {
  document.querySelector('.panel').classList.toggle('refused', Boolean(model.refused));
  $('notice').hidden = !model.refused;
  $('notice').textContent = model.refused ? window.t(REFUSED[model.refused] || REFUSED.internal) : '';
  for (const tab of tabs) {
    const on = tab.dataset.view === model.view;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`panel-${tab.dataset.view}`).hidden = !on;
  }
  const empty = { network: model.network.size === 0, console: con.size() === 0, budget: !model.budget || model.budget.requests === 0 };
  for (const name of VIEWS) $(`panel-${name}`).querySelector('.empty').hidden = !empty[name];
  $('budget-body').hidden = empty.budget;
  setCount('network', model.network.size);
  setCount('console', con.size());
  if (model.view === 'network' && net.stick) scroller.scrollTop = scroller.scrollHeight;
  if (model.view === 'console') con.reveal();
  const label = window.t(DOCK_LABEL[model.dock]);
  $('dock').setAttribute('aria-pressed', String(model.dock === 'right'));
  $('dock').title = $('dock').ariaLabel = label;
  grip.closest('.panel').dataset.dock = model.dock;
  grip.setAttribute('aria-orientation', model.dock === 'right' ? 'vertical' : 'horizontal');
  grip.setAttribute('aria-valuenow', String(model.size));
};

const load = (shot) => {
  model.view = VIEWS.includes(shot.view) ? shot.view : 'network';
  model.dock = shot.dock;
  model.size = shot.size;
  model.refused = shot.refused;
  const incoming = shot.network || [];
  const keep = new Set(incoming.map((e) => e.id));
  for (const id of [...net.rows.keys()]) if (!keep.has(id)) dropRow(id);
  upsert(incoming);
  con.set(shot.console || []);
  model.budget = shot.budget || null;
  if (model.budget) budget.set(model.budget);
  render();
};

const reload = () => api.snapshot().then(load, () => {});

const choose = (name, focus) => {
  if (model.view === name) return;
  model.view = name;
  render();
  if (focus) $(`tab-${name}`).focus();
  api.view(name).catch(() => {});
};

for (const tab of tabs) tab.addEventListener('click', () => choose(tab.dataset.view));
$('tabs').addEventListener('keydown', (e) => {
  const at = VIEWS.indexOf(model.view);
  const next = { ArrowRight: (at + 1) % VIEWS.length, ArrowLeft: (at + VIEWS.length - 1) % VIEWS.length, Home: 0, End: VIEWS.length - 1 }[e.key];
  if (next === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  choose(VIEWS[next], true);
});

const applied = (now) => { model.dock = now.dock; model.size = now.size; render(); };
let want = null;
const resize = (size) => {
  want = size;
  return api.resize(size).then((now) => { if (want === size) want = null; applied(now); }, () => { want = null; });
};
$('dock').addEventListener('click', () => api.setDock(model.dock === 'right' ? 'bottom' : 'right').then(applied, () => {}));

const drag = { on: false, from: 0, size: 0, next: 0, frame: 0 };
const along = (e) => (model.dock === 'right' ? e.screenX : e.screenY);
grip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  grip.setPointerCapture(e.pointerId);
  Object.assign(drag, { on: true, from: along(e), size: model.size, next: model.size });
  grip.classList.add('dragging');
});
grip.addEventListener('pointermove', (e) => {
  if (!drag.on) return;
  drag.next = drag.size + drag.from - along(e);
  if (!drag.frame) drag.frame = requestAnimationFrame(() => { drag.frame = 0; resize(drag.next); });
});
grip.addEventListener('lostpointercapture', () => {
  if (!drag.on) return;
  drag.on = false;
  cancelAnimationFrame(drag.frame);
  drag.frame = 0;
  grip.classList.remove('dragging');
  if (drag.next !== model.size) resize(drag.next);
});
const nudge = (e, step) => { e.preventDefault(); resize((want ?? model.size) + step); };
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  nudge(e, e.key === 'ArrowUp' ? STEP : -STEP);
});
grip.addEventListener('keydown', (e) => {
  const at = (model.dock === 'right' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).indexOf(e.key);
  if (at < 0 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  nudge(e, at ? -STEP : STEP);
});
$('full').addEventListener('click', () => api.openNative().catch(() => {}));
$('close').addEventListener('click', () => api.close().catch(() => {}));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  api.close().catch(() => {});
});

$('net-search').addEventListener('input', (e) => {
  net.query = e.target.value.trim().toLowerCase();
  repaintAll();
});
$('net-search').addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !e.target.value) return;
  e.preventDefault();
  e.target.value = '';
  net.query = '';
  repaintAll();
});
$('net-clear').addEventListener('click', clearNetwork);
scroller.addEventListener('scroll', () => {
  net.stick = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 8;
});

api.onNetwork((delta) => {
  upsert(delta.entries || []);
  render();
});
api.onConsole((delta) => {
  con.add(delta.entries || []);
  render();
});
api.onBudget((next) => {
  model.budget = next;
  budget.set(next);
  render();
});
api.onState(reload);

window.onLanguage(() => { repaintAll(); con.repaint(); budget.repaint(); render(); });
window.i18nReady.then(() => reload());
