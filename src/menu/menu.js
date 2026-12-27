// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const menu = window.guppyMenu;
const list = document.getElementById('menu');
const SYMBOL = { 'new-tab': 'plus', window: 'window', private: 'private', split: 'split', reader: 'reading', clips: 'clips', 'bookmarks-bar': 'bookmarksbar', bookmarks: 'star', history: 'history', downloads: 'download', settings: 'settings', 'zoom-in': 'zoomin', 'zoom-out': 'zoomout', 'zoom-reset': 'zoomreset', fullscreen: 'fullscreen', devtools: 'devtools', inspector: 'inspector' };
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

const render = ({ entries, private: isPrivate }) => {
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
  const inZoom = document.activeElement?.closest('.zoom');
  const to = { Home: 'first', End: 'last', ArrowDown: 'next', ArrowUp: 'prev', Tab: e.shiftKey ? 'prev' : 'next' }[e.key];
  if (e.key === 'Escape') { e.preventDefault(); menu.close(true); return; }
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
const listeners = [menu.onFocus(() => list.focus())];
load().then(() => Promise.all(listeners.map((off) => off.ready))).then(() => window.__TAURI__.core.invoke('menu_ready'));
