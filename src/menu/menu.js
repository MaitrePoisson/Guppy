// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const menu = window.guppyMenu;
const list = document.getElementById('menu');
const ZOOM_TEXT = { zoomOut: '\u2212', zoomReset: '100%', zoomIn: '+' };

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const item = (entry, text) => {
  const button = el('button', 'item');
  button.type = 'button';
  button.dataset.id = entry.id;
  button.setAttribute('role', 'menuitem');
  if (text) {
    button.textContent = text;
    button.setAttribute('aria-label', entry.label);
  } else {
    button.append(el('span', 'label', entry.label), el('span', 'accel', entry.accel || ''));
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
  row.append(el('span', 'name', entry.label), ...entry.items.map((sub) => item(sub, ZOOM_TEXT[sub.id] || sub.label)));
  return row;
};

const render = ({ entries }) => {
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

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); menu.close(true); }
});
window.onLanguage(load);
const listeners = [menu.onFocus(() => list.focus())];
load().then(() => Promise.all(listeners.map((off) => off.ready))).then(() => window.__TAURI__.core.invoke('menu_ready'));
