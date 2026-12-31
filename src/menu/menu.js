// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const menu = window.guppyMenu;
const list = document.getElementById('menu');
const SYMBOL = { 'new-tab': 'plus', window: 'window', private: 'private', split: 'split', reader: 'reading', clips: 'clips', qr: 'qr', 'bookmarks-bar': 'bookmarksbar', bookmarks: 'star', history: 'history', downloads: 'download', settings: 'settings', about: 'about', 'zoom-in': 'zoomin', 'zoom-out': 'zoomout', 'zoom-reset': 'zoomreset', fullscreen: 'fullscreen', devtools: 'devtools', inspector: 'inspector' };
const SVG = 'http://www.w3.org/2000/svg';

const icon = (symbol) => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ico');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `../theme/icons.svg#i-${symbol}`);
  svg.append(use);
  return svg;
};

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const item = (entry, iconOnly) => {
  const button = el('button', 'item');
  button.type = 'button';
  button.tabIndex = -1;
  button.dataset.id = entry.id;
  button.setAttribute('role', 'menuitem');
  if (iconOnly) {
    button.append(icon(SYMBOL[entry.icon]));
    button.setAttribute('aria-label', entry.label);
    button.title = entry.accel ? `${entry.label} (${entry.accel})` : entry.label;
  } else {
    button.append(icon(SYMBOL[entry.icon]), el('span', 'label', entry.label), el('span', 'accel', entry.accel || ''));
  }
  if (entry.checked !== null && entry.checked !== undefined) {
    button.setAttribute('role', 'menuitemcheckbox');
    button.setAttribute('aria-checked', String(entry.checked));
  }
  button.disabled = entry.enabled === false;
  button.addEventListener('click', () => { menu.run(entry.id).catch(() => {}); });
  return button;
};

const zoomRow = (entry) => {
  const row = el('div', 'zoom');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', entry.label);
  const name = el('span', 'name');
  name.append(icon('search'), el('span', 'label', entry.label));
  row.append(name, ...entry.items.map((sub) => item(sub, true)));
  return row;
};

let trail = [];
let shown = null;

const row = (label, picture, act, more) => {
  const button = el('button', 'item');
  button.type = 'button';
  button.tabIndex = -1;
  button.setAttribute('role', 'menuitem');
  button.title = label;
  const mark = picture.src ? Object.assign(el('img', 'ico'), { src: picture.src, alt: '' }) : icon(picture.symbol);
  button.append(mark, el('span', 'label', label));
  if (more) button.append(icon('right'));
  button.addEventListener('click', (e) => { e.stopPropagation(); act(); });
  return button;
};

const pictureOf = (node) => (node.type === 'folder' ? { symbol: 'folder' } : node.icon ? { src: node.icon } : { symbol: 'star' });
const pick = (action, node) => menu.run(`bm:${action}:${node.id}`).catch(() => {});

const renameForm = (node) => {
  const form = el('form', 'rename');
  const field = Object.assign(el('input', 'field'), { value: node.title === node.url ? '' : node.title, maxLength: 200, autocomplete: 'off', spellcheck: false });
  field.setAttribute('aria-label', shown.labels.name);
  field.required = node.type === 'folder';
  const save = Object.assign(el('button', 'btn btn-primary btn-sm', shown.labels.save), { type: 'submit' });
  form.append(field, save);
  form.addEventListener('submit', (e) => { e.preventDefault(); menu.run(`bm:rename:${node.id}`, field.value.trim() || node.url).catch(() => {}); });
  return form;
};

const actions = (node) => {
  const { labels } = shown;
  const found = node.type === 'folder' ? [] : [row(labels.openNewTab, { symbol: 'plus' }, () => pick('tab', node))];
  found.push(row(labels.rename, { symbol: 'edit' }, () => step({ rename: node })), row(labels.delete, { symbol: 'close' }, () => pick('delete', node)));
  return found;
};

const entryOf = (node) => {
  const folder = node.type === 'folder';
  const button = row(node.label, pictureOf(node), () => (folder ? step(node) : pick('open', node)), folder);
  button.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); step({ context: node }); });
  button.addEventListener('keydown', (e) => {
    if (folder && e.key === 'ArrowRight') { e.preventDefault(); step(node); }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); step({ context: node }); }
  });
  return button;
};

const draw = () => {
  list.replaceChildren();
  const at = trail.at(-1);
  if (at) {
    const back = row(shown.labels.back, { symbol: 'back' }, () => { trail.pop(); draw(); });
    const head = el('div', 'group');
    head.append(back, el('div', 'heading', (at.context ?? at.rename ?? at).label));
    list.append(head);
  }
  const group = el('div', 'group');
  group.setAttribute('role', 'group');
  if (at?.rename) group.append(renameForm(at.rename));
  else if (shown.item) group.append(...actions(shown.nodes[0]));
  else if (at?.context) group.append(...actions(at.context));
  else {
    const nodes = at ? at.children : shown.nodes;
    group.append(...(nodes.length ? nodes.map(entryOf) : [el('div', 'heading', shown.labels.empty)]));
  }
  list.append(group);
  list.scrollTop = 0;
  const field = list.querySelector('.rename input');
  if (!field) return list.focus();
  field.focus();
  field.select();
};

const step = (to) => { trail.push(to); draw(); };

const qrCard = ({ title, url, size, path }) => {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'code');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', title);
  const squares = document.createElementNS(SVG, 'path');
  squares.setAttribute('d', path);
  svg.append(squares);
  const address = el('div', 'address', url);
  address.title = url;
  list.replaceChildren(el('div', 'heading', title), svg, address);
  list.focus();
};

const render = (content) => {
  if (content.kind === 'qr') {
    document.documentElement.dataset.kind = 'qr';
    shown = null;
    qrCard(content);
    return;
  }
  const bookmarks = content.kind === 'bookmarks';
  document.documentElement.dataset.kind = bookmarks ? 'bookmarks' : 'app';
  if (bookmarks) {
    shown = content;
    trail = [];
    draw();
    return;
  }
  shown = null;
  const { entries, private: isPrivate } = content;
  document.documentElement.dataset.private = String(!!isPrivate);
  list.replaceChildren();
  let group = el('div', 'group');
  group.setAttribute('role', 'group');
  for (const entry of entries) {
    if (entry.type === 'separator') {
      list.append(group);
      group = el('div', 'group');
      group.setAttribute('role', 'group');
    } else group.append(entry.type === 'submenu' ? zoomRow(entry) : item(entry));
  }
  list.append(group);
};

const load = () => window.i18nReady.then(() => menu.entries()).then(render);

const items = () => [...list.querySelectorAll('[role^=menuitem]:not(:disabled)')];
const label = (button) => (button.querySelector('.label')?.textContent || button.getAttribute('aria-label') || '').toLowerCase();

const move = (to) => {
  const all = items();
  const at = all.indexOf(document.activeElement);
  const next = { first: 0, last: all.length - 1, next: at + 1, prev: at < 0 ? all.length - 1 : at - 1 }[to];
  all[(next + all.length) % all.length]?.focus();
};

document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.target.closest('.rename') && e.key !== 'Escape') return;
  const inZoom = document.activeElement?.closest('.zoom');
  const to = { Home: 'first', End: 'last', ArrowDown: 'next', ArrowUp: 'prev', Tab: e.shiftKey ? 'prev' : 'next' }[e.key];
  if (e.key === 'Escape') { e.preventDefault(); menu.close(!shown); return; }
  if (e.key === 'ArrowLeft' && shown && trail.length) { e.preventDefault(); trail.pop(); draw(); return; }
  if (to) { e.preventDefault(); move(to); return; }
  if (inZoom && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
    e.preventDefault();
    move(e.key === 'ArrowRight' ? 'next' : 'prev');
    return;
  }
  if (e.key.length === 1 && e.key !== ' ') {
    const all = items().filter((b) => label(b).startsWith(e.key.toLowerCase()));
    const after = all.find((b) => b.compareDocumentPosition(document.activeElement) & Node.DOCUMENT_POSITION_PRECEDING);
    (after || all[0])?.focus();
  }
});
window.onLanguage(load);
document.addEventListener('click', (e) => { if (shown && !list.contains(e.target)) menu.close(false); });
const listeners = [menu.onFocus(() => load().then(() => (list.querySelector('.rename input') ?? list).focus()))];
load().then(() => Promise.all(listeners.map((off) => off.ready))).then(() => window.__TAURI__.core.invoke('menu_ready'));
