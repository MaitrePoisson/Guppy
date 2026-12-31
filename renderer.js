// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
let msgs = {};
const tr = (key, fallback) => msgs[key] ?? fallback;
const icon = (name, size) => `<svg width="${size}" height="${size}" aria-hidden="true"><use href="src/theme/icons.svg#i-${name}"/></svg>`;
const tabbar = document.getElementById('tabbar');
const tabsEl = Object.assign(document.createElement('div'), { id: 'tabs' });
tabsEl.addEventListener('wheel', (e) => { tabsEl.scrollLeft += e.deltaY || e.deltaX; }, { passive: true });
const newBtn = Object.assign(document.createElement('button'), { id: 'newtab', className: 'btn-icon btn-sm', title: 'New tab', ariaLabel: 'New tab' });
newBtn.innerHTML = icon('plus', 14);
newBtn.onclick = () => window.guppy.tabs.create();
const privateBadge = Object.assign(document.createElement('span'), { id: 'private-badge', hidden: true, textContent: 'Private' });
const dragZone = Object.assign(document.createElement('div'), { id: 'drag-zone' });
dragZone.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  if (e.detail === 2) window.guppy.frame.toggleMaximize();
  else if (e.detail === 1) window.guppy.frame.startDrag();
});
for (const edge of ['North', 'NorthWest', 'NorthEast', 'West', 'East']) {
  const strip = Object.assign(document.createElement('div'), { className: 'resize-edge' });
  strip.dataset.edge = edge;
  strip.addEventListener('mousedown', (e) => { if (e.button === 0) { e.preventDefault(); window.guppy.frame.startDrag(edge); } });
  document.body.append(strip);
}
const controls = Object.assign(document.createElement('div'), { id: 'window-controls' });
const frameBtn = (id, name, action) => {
  const b = Object.assign(document.createElement('button'), { id, className: 'frame-btn', type: 'button' });
  b.onclick = action;
  controls.append(b);
  return b;
};
const minBtn = frameBtn('win-minimize', 'minimize', () => window.guppy.frame.minimize());
const maxBtn = frameBtn('win-maximize', 'maximize', () => window.guppy.frame.toggleMaximize());
const closeBtn = frameBtn('win-close', 'close', () => window.guppy.frame.close());
minBtn.innerHTML = icon('minimize', 14);
closeBtn.innerHTML = icon('close', 14);
let maximized = false;
let fullscreen = false;
const syncMaximize = () => {
  document.documentElement.dataset.fixed = String(maximized || fullscreen);
  const key = maximized ? 'restore' : 'maximize';
  maxBtn.innerHTML = icon(key, 14);
  maxBtn.title = maxBtn.ariaLabel = maximized ? tr('window.restore', 'Restore') : tr('window.maximize', 'Maximize');
};
const syncFrame = () => {
  minBtn.title = minBtn.ariaLabel = tr('window.minimize', 'Minimize');
  closeBtn.title = closeBtn.ariaLabel = tr('window.close', 'Close window');
  syncMaximize();
};
const takeState = (s) => { maximized = s.maximized; fullscreen = s.fullscreen; syncMaximize(); };
const onFrame = window.guppy.frame.onState(takeState);
onFrame.ready.then(() => window.guppy.frame.state()).then(takeState);
syncFrame();
tabbar.append(tabsEl, newBtn, privateBadge, dragZone, controls);
window.guppy.private.state().then((on) => {
  document.documentElement.dataset.private = String(on);
  privateBadge.hidden = !on;
});

const CLOSE_SVG = icon('close', 12);
const els = new Map();
const SPLIT_BAR = 6;
const SPLIT_MIN = 200;

const labelClose = (b) => { b.title = b.ariaLabel = tr('tabs.close', 'Close tab'); };

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.dataset.id = id;
  el.innerHTML = '<span class="spinner"></span><img class="favicon" alt=""><span class="letter" aria-hidden="true"></span><span class="title"></span><button class="audio btn-icon btn-sm" hidden></button><button class="close btn-icon btn-sm"></button>';
  el.querySelector('.close').innerHTML = CLOSE_SVG;
  labelClose(el.querySelector('.close'));
  el.querySelector('.favicon').onerror = (e) => { e.target.hidden = true; };
  el.addEventListener('click', () => window.guppy.tabs.activate(id));
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    pressed = { id, x: e.clientX, y: e.clientY, offset: e.clientX - el.getBoundingClientRect().left };
    try { el.setPointerCapture(e.pointerId); } catch {}
  });
  el.addEventListener('pointermove', (e) => { if (pressed?.id === id) pullTab(el, e); });
  el.addEventListener('pointerup', () => dropTab());
  el.addEventListener('pointercancel', () => { pressed = null; endDrag(); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); window.guppy.tabs.menu(id, Math.round(e.clientX), Math.round(e.clientY)); });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    window.guppy.tabs.menu(id, Math.round(r.left), Math.round(r.bottom));
  });
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  el.addEventListener('auxclick', (e) => { if (e.button === 1 && !el.classList.contains('pinned')) window.guppy.tabs.close(id); });
  el.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); window.guppy.tabs.close(id); });
  el.querySelector('.audio').addEventListener('click', (e) => { e.stopPropagation(); window.guppy.tabs.action(id, 'mute'); });
  return el;
}

const TEAR = 24;
const EDGE = 32;
const EDGE_STEP = 12;
let drag = null;
let pressed = null;
let dropSlot = null;
let pending = null;

function showSlot(slot) {
  dropSlot = slot;
  const kids = [...tabsEl.children];
  kids.forEach((k, i) => { k.classList.toggle('drop-before', i === slot); k.classList.toggle('drop-after', slot === kids.length && i === kids.length - 1); });
}

function clearSlot() {
  dropSlot = null;
  for (const k of tabsEl.children) k.classList.remove('drop-before', 'drop-after');
}

function endDrag() {
  if (!drag) return;
  drag = null;
  clearSlot();
  for (const k of tabsEl.children) k.classList.remove('dragging');
  if (pending) { const l = pending; pending = null; onTabs(l); }
}

const isOutside = (e) => ['Files', 'text/uri-list'].some((type) => e.dataTransfer?.types.includes(type));
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => {
  if (!isOutside(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'none';
});

function slotAt(x) {
  const kids = [...tabsEl.children];
  const i = kids.findIndex((k) => { const r = k.getBoundingClientRect(); return x < r.left + r.width / 2; });
  return i < 0 ? kids.length : i;
}

function scrollDrag() {
  if (!drag?.edge) return;
  tabsEl.scrollLeft += drag.edge;
  showSlot(slotAt(drag.x));
  requestAnimationFrame(scrollDrag);
}

function pullTab(el, e) {
  const { id } = pressed;
  if (!drag) {
    if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 6) return;
    drag = { id };
    el.classList.add('dragging');
  }
  const r = tabbar.getBoundingClientRect();
  const away = e.clientY < r.top - TEAR || e.clientY > r.bottom + TEAR || e.clientX < r.left - TEAR || e.clientX > r.right + TEAR;
  if (!away) {
    const view = tabsEl.getBoundingClientRect();
    const scrolling = drag.edge;
    drag.x = e.clientX;
    drag.edge = e.clientX < view.left + EDGE ? -EDGE_STEP : e.clientX > view.right - EDGE ? EDGE_STEP : 0;
    if (drag.edge && !scrolling) requestAnimationFrame(scrollDrag);
    return showSlot(slotAt(e.clientX));
  }
  const grab = Math.round(Math.max(0, pressed.offset) + 6);
  pressed = null;
  try { el.releasePointerCapture(e.pointerId); } catch {}
  endDrag();
  window.guppy.tabs.tear(id, grab, 18).catch(() => {});
}

function dropTab() {
  pressed = null;
  if (!drag) return;
  const { id } = drag;
  const slot = dropSlot;
  const from = [...tabsEl.children].findIndex((k) => Number(k.dataset.id) === id);
  endDrag();
  if (slot !== null && from >= 0) window.guppy.tabs.move(id, slot > from ? slot - 1 : slot);
}

window.guppy.tabs.onHover((x) => (x === null ? clearSlot() : showSlot(slotAt(x))));
window.guppy.tabs.onDrop(({ windowId, tabId, x }) => {
  clearSlot();
  window.guppy.tabs.adopt(windowId, tabId, slotAt(x)).catch(() => {});
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag) { pressed = null; endDrag(); } });

function syncAudio(button, t) {
  button.hidden = !t.audible && !t.muted;
  const name = t.muted ? 'muted' : 'sound';
  if (button.dataset.icon !== name) { button.dataset.icon = name; button.innerHTML = icon(name, 12); }
  button.title = button.ariaLabel = t.muted ? tr('tabs.unmute', 'Unmute tab') : tr('tabs.mute', 'Mute tab');
}

function render(list) {
  const ids = new Set(list.map((t) => t.id));
  for (const [id, el] of els) if (!ids.has(id)) { el.remove(); els.delete(id); }
  list.forEach((t, i) => {
    let el = els.get(t.id);
    if (!el) { el = makeTab(t.id); els.set(t.id, el); }
    if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null);
    el.classList.toggle('active', t.active);
    el.classList.toggle('in-split', !!t.inSplit);
    if (t.active) el.scrollIntoView({ inline: 'nearest' });
    el.classList.toggle('loading', t.loading);
    el.classList.toggle('discarded', !!t.discarded);
    el.classList.toggle('pinned', !!t.pinned);
    el.querySelector('.letter').textContent = [...t.title][0] || '';
    el.title = t.title;
    el.querySelector('.title').textContent = t.title;
    const img = el.querySelector('.favicon');
    if (img.getAttribute('src') !== (t.favicon || '')) { img.hidden = !t.favicon; if (t.favicon) img.src = t.favicon; else img.removeAttribute('src'); }
    syncAudio(el.querySelector('.audio'), t);
  });
}

const RELOAD_SVG = icon('reload', 16);
const STOP_SVG = icon('close', 16);
const $ = (id) => document.getElementById(id);
const omnibox = $('omnibox');
let active = null;
let editing = false;

function syncToolbar() {
  $('back').disabled = !active?.canGoBack;
  $('forward').disabled = !active?.canGoForward;
  const reload = $('reload');
  const mode = active?.loading ? 'stop' : 'reload';
  if (reload.dataset.mode !== mode) {
    reload.dataset.mode = mode;
    reload.innerHTML = mode === 'stop' ? STOP_SVG : RELOAD_SVG;
  }
  reload.title = reload.ariaLabel = mode === 'stop' ? tr('toolbar.stop', 'Stop') : tr('toolbar.reload', 'Reload');
}

function syncStar() {
  const star = $('star'), on = !!active?.bookmarked;
  star.disabled = !/^https?:/i.test(active?.url || '');
  star.classList.toggle('on', on);
  star.querySelector('use').setAttribute('href', `src/theme/icons.svg#i-${on ? 'starfill' : 'star'}`);
  star.ariaPressed = String(on);
  star.title = star.ariaLabel = on ? tr('toolbar.bookmarkRemove', 'Remove from bookmarks') : tr('toolbar.bookmarkAdd', 'Add to bookmarks');
}

const badge = $('blocked'), badgeCount = badge.querySelector('span');
let adblockOn = true, adblockAllow = [];
const refreshAdblock = () => window.guppy.adblock.state().then((s) => { adblockOn = s.enabled; adblockAllow = s.allowlist; syncBadge(); }, () => {});
function syncReader() {
  const button = $('reader'), on = !!active?.reader;
  button.disabled = !on && (!/^https?:/i.test(active?.url || '') || !!active?.error);
  button.ariaPressed = String(on);
  button.ariaLabel = on ? tr('toolbar.readerExit', 'Exit reader view') : tr('toolbar.reader', 'Reader view');
  button.title = `${button.ariaLabel} (Ctrl+Alt+R)`;
}

function syncPip() {
  const button = $('pip'), on = !!active?.pip;
  button.hidden = !on && !active?.audible;
  button.ariaPressed = String(on);
  button.ariaLabel = on ? tr('toolbar.pipExit', 'Close floating video') : tr('toolbar.pip', 'Floating video');
  button.title = `${button.ariaLabel} (Alt+P)`;
}

function syncPip() {
  const button = $('pip'), on = !!active?.pip;
  button.hidden = !on && !active?.audible;
  button.ariaPressed = String(on);
  button.ariaLabel = on ? tr('toolbar.pipExit', 'Close floating video') : tr('toolbar.pip', 'Floating video');
  button.title = `${button.ariaLabel} (Alt+P)`;
}

function syncBadge() {
  const url = active?.url || '', n = active?.blocked || 0;
  badge.hidden = !/^https?:/i.test(url);
  if (badge.hidden) { badge.removeAttribute('title'); badge.removeAttribute('aria-label'); return; }
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  badge.classList.toggle('off', !n || !adblockOn || adblockAllow.includes(host));
  badgeCount.textContent = n > 99 ? '99+' : String(n);
  badge.title = badge.ariaLabel = tr('adblock.badge', '{n} blocked').replace('{n}', n);
}

window.__TAURI__?.event?.listen('settings:changed', refreshAdblock);

const lock = $('lock');
let lockSeq = 0;
let lockHost = '';
function syncLock() {
  const seq = ++lockSeq;
  let host = '';
  try { host = /^https?:/i.test(active?.url || '') ? new URL(active.url).hostname : ''; } catch {}
  const show = (state) => { if (seq === lockSeq) { lock.dataset.state = state; lock.title = lock.ariaLabel = tr('lock.' + state, 'Site permissions'); } };
  if (!host || host !== lockHost) show('default');
  lockHost = host;
  if (!host) return;
  window.guppy.permissions.site(host).then((site) => {
    const values = Object.values(site);
    show(values.includes('block') ? 'blocked' : values.some((v) => v !== 'ask') ? 'custom' : 'default');
  }, () => {});
}
window.guppy.permissions.onChange(syncLock);
lock.onclick = () => {
  if (!active) return;
  const r = lock.getBoundingClientRect();
  window.guppy.permissions.menu(active.id, Math.round(r.left), Math.round(r.bottom)).catch(() => {});
};

badge.onclick = () => {
  if (!active) return;
  const r = badge.getBoundingClientRect();
  window.guppy.adblock.menu(active.id, Math.round(r.left), Math.round(r.bottom)).catch(() => {});
};

const shownAddress = () => (!active || /^guppy:\/\/home\/?([?#]|$)/.test(active.url) ? '' : active.url || '');
function restoreOmnibox() { omnibox.value = shownAddress(); editing = false; }

const onTabs = (list) => {
  if (drag) { pending = list; return; }
  const prev = active;
  render(list);
  active = list.find((t) => t.active) || null;
  if (active?.id !== prev?.id) { editing = false; closeSuggestions(); }
  if (!editing) omnibox.value = shownAddress();
  syncToolbar();
  syncStar();
  syncReader();
  syncPip();
  syncBadge();
  syncLock();
  if (active?.id !== prev?.id || active?.url !== prev?.url) refreshAdblock();
};

for (const name of ['back', 'forward', 'home']) $(name).onclick = () => active && window.guppy.tabs.action(active.id, name);
$('star').onclick = () => active && window.guppy.bookmarks.toggle();
const readerLive = $('reader-live');
let readerTimer = 0;
$('reader').onclick = async () => {
  const { state } = await window.guppy.reader.toggle().catch(() => ({ state: 'unavailable' }));
  if (state !== 'unavailable') return;
  readerLive.textContent = tr('reader.unavailable', 'Reader view unavailable on this page');
  clearTimeout(readerTimer);
  readerTimer = setTimeout(() => { readerLive.textContent = ''; }, 4000);
};
$('pip').onclick = () => active && window.guppy.tabs.action(active.id, 'pip');
$('reload').onclick = () => active && window.guppy.tabs.action(active.id, active.loading ? 'stop' : 'reload');
$('menu').onclick = () => {
  const r = $('menu').getBoundingClientRect();
  window.guppy.ui.menuToggle(Math.round(r.right), Math.round(r.bottom)).catch(() => {});
};
window.guppy.ui.onFocusMenu(() => $('menu').focus());
window.guppy.ui.onFocusOmnibox(() => { omnibox.focus(); omnibox.select(); });
omnibox.addEventListener('focus', () => omnibox.select());
let suggested = [];
let picked = -1;
let suggestRun = 0;
let typed = '';

function closeSuggestions() {
  suggestRun += 1;
  if (!suggested.length) return;
  suggested = [];
  picked = -1;
  window.guppy.suggest.hide().catch(() => {});
}

async function suggest() {
  const run = ++suggestRun;
  const r = omnibox.getBoundingClientRect();
  typed = omnibox.value;
  const rows = await window.guppy.suggest.query(typed, Math.round(r.left), Math.round(r.bottom), Math.round(r.width)).catch(() => []);
  if (run !== suggestRun) {
    if (!suggested.length) window.guppy.suggest.hide().catch(() => {});
    return;
  }
  suggested = rows;
  picked = -1;
}

function move(step) {
  const count = suggested.length + 1;
  picked = ((picked + 1 + step + count) % count) - 1;
  omnibox.value = picked < 0 ? typed : suggested[picked].url;
  window.guppy.suggest.select(picked < 0 ? null : picked).catch(() => {});
}

omnibox.addEventListener('input', () => { editing = true; suggest(); });
omnibox.addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement === omnibox && document.hasFocus()) return;
    closeSuggestions();
    if (editing) restoreOmnibox();
  }, 150);
});
omnibox.addEventListener('keydown', (e) => {
  if (suggested.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
  else if (e.key === 'Escape' && suggested.length) { omnibox.value = typed; closeSuggestions(); }
  else if (e.key === 'Escape') { restoreOmnibox(); omnibox.select(); }
  else if (e.key === 'Enter') {
    const text = omnibox.value.trim();
    closeSuggestions();
    if (!text || !active) { restoreOmnibox(); return; }
    editing = false;
    window.guppy.tabs.navigate(active.id, text);
    omnibox.blur();
  }
});

const bar = $('bookmarks-bar'), items = $('bm-items'), more = $('bm-more');
const FOLDER_SVG = icon('folder', 14);
const PAGE_SVG = icon('star', 14);
let barNodes = [];

function fitBar() {
  const all = [...items.children];
  for (const b of all) b.hidden = false;
  more.hidden = true;
  if (items.scrollWidth <= items.clientWidth) return;
  more.hidden = false;
  for (let i = all.length; i > 0 && items.scrollWidth > items.clientWidth; ) all[--i].hidden = true;
}

const siteName = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };

const ENTRY_MIME = 'application/x-guppy-bookmark';
let entry = null;

const clearDrop = () => items.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((b) => b.classList.remove('drop-before', 'drop-after', 'drop-into'));

function dropAt(e) {
  const over = e.target.closest('.bm');
  const others = barNodes.filter((n) => n.id !== entry);
  if (!over || !items.contains(over)) return { parentId: null, index: others.length };
  if (over.dataset.id === entry) return null;
  const node = barNodes.find((n) => n.id === over.dataset.id);
  if (!node) return null;
  const r = over.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  if (node.type === 'folder' && x > 0.25 && x < 0.75) return { over, mark: 'drop-into', parentId: node.id, index: node.children.filter((n) => n.id !== entry).length };
  const after = x >= 0.5;
  return { over, mark: after ? 'drop-after' : 'drop-before', parentId: null, index: others.indexOf(node) + (after ? 1 : 0) };
}

bar.addEventListener('dragover', (e) => {
  if (!entry) return;
  clearDrop();
  const to = dropAt(e);
  if (!to) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  to.over?.classList.add(to.mark);
});
bar.addEventListener('dragleave', (e) => { if (!bar.contains(e.relatedTarget)) clearDrop(); });
bar.addEventListener('drop', (e) => {
  if (!entry) return;
  e.preventDefault();
  const to = dropAt(e);
  const id = entry;
  entry = null;
  clearDrop();
  if (to) window.guppy.bookmarks.move(id, to.parentId, to.index).catch(() => {});
});

function renderBar() {
  items.textContent = '';
  for (const n of barNodes) {
    const b = document.createElement('button');
    b.className = 'bm btn-ghost btn-sm';
    b.dataset.id = n.id;
    const unnamed = n.type !== 'folder' && n.title === n.url;
    if (n.icon) b.append(Object.assign(document.createElement('img'), { className: 'bm-icon', src: n.icon, alt: '', draggable: false }));
    else b.innerHTML = n.type === 'folder' ? FOLDER_SVG : PAGE_SVG;
    if (!unnamed || !n.icon) b.append(Object.assign(document.createElement('span'), { textContent: unnamed ? siteName(n.url) : n.title }));
    if (unnamed) b.setAttribute('aria-label', siteName(n.url));
    b.title = n.type === 'folder' ? n.title : n.url;
    if (n.type === 'folder') b.setAttribute('aria-haspopup', 'menu');
    b.onclick = () => {
      if (n.type === 'folder') { const r = b.getBoundingClientRect(); window.guppy.bookmarks.folderMenu(n.id, Math.round(r.left), Math.round(r.bottom)); }
      else window.guppy.bookmarks.open(n.id);
    };
    b.draggable = true;
    b.ondragstart = (e) => {
      entry = n.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(ENTRY_MIME, n.id);
      b.classList.add('dragging');
    };
    b.ondragend = () => { entry = null; b.classList.remove('dragging'); clearDrop(); };
    b.oncontextmenu = (e) => { e.preventDefault(); window.guppy.bookmarks.itemMenu(n.id, Math.round(e.clientX), Math.round(e.clientY)); };
    items.append(b);
  }
  fitBar();
}

more.onclick = () => {
  const r = more.getBoundingClientRect();
  const hidden = [...items.children].filter((b) => b.hidden).map((b) => b.dataset.id);
  window.guppy.bookmarks.overflowMenu(hidden, Math.round(r.left), Math.round(r.bottom));
};
const refreshBar = () => bar.hidden || window.guppy.bookmarks.barItems().then((tree) => { barNodes = tree; renderBar(); });
window.guppy.bookmarks.onChange(refreshBar);
new ResizeObserver(() => { if (!bar.hidden) fitBar(); }).observe(bar);
const showBar = (on) => { bar.hidden = !on; if (on) refreshBar(); else items.textContent = ''; };
window.guppy.ui.onBookmarksBar(showBar);
window.guppy.settings.get().then((s) => showBar(s.bookmarksBar));

const upd = $('update'), updText = upd.querySelector('span'), updLive = $('update-live');
let updState = { status: 'idle' };
let updSeen = null;
let updDismissed = null;
function syncUpdate() {
  const { status, progress = 0, error, kind } = updState;
  const cause = status === 'error' ? tr(`update.error.${msgs[`update.error.${kind}`] ? kind : 'other'}`, 'Update failed') : '';
  const text = {
    available: tr('update.available', 'Update available'),
    downloading: tr('update.downloading', 'Downloading {n}%').replace('{n}', progress),
    ready: tr('update.ready', 'Restart to update'),
    installing: tr('update.installing', 'Installing\u2026'),
    error: tr('update.failed', 'Update failed'),
  }[status];
  upd.hidden = !text || (status === 'error' && updDismissed === error);
  upd.classList.toggle('error', status === 'error');
  upd.setAttribute('aria-disabled', String(status === 'downloading' || status === 'installing'));
  updText.textContent = text ?? '';
  upd.title = !text ? '' : status === 'error' ? [cause, error].filter(Boolean).join('\n') : text;
  if (upd.hidden) { updSeen = null; updLive.textContent = ''; return; }
  const seen = status + '|' + kind + '|' + document.documentElement.lang;
  if (updSeen !== seen) {
    updSeen = seen;
    updLive.textContent = status === 'downloading' ? tr('update.downloadingLive', 'Downloading update') : cause || text;
  }
}
upd.onclick = () => {
  if (updState.status === 'error') { updDismissed = updState.error; syncUpdate(); }
  else if (updState.status === 'available' || updState.status === 'ready') Promise.resolve(confirm(tr('update.confirm', 'Guppy will restart to install the update. Continue?'))).then((ok) => ok && window.guppy.update.install(), () => {});
};
const onUpdate = (s) => { updState = s; if (s.status !== 'error') updDismissed = null; syncUpdate(); };
let updPushed = false;
const offUpdate = window.guppy.update.onState((s) => { updPushed = true; onUpdate(s); });
offUpdate.ready.then(() => window.guppy.update.get()).then((s) => { if (!updPushed) onUpdate(s); });

function applyLanguage({ lang, messages }) {
  msgs = messages;
  document.documentElement.lang = lang;
  for (const attr of ['title', 'aria-label', 'placeholder']) {
    for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, tr(el.getAttribute(`data-i18n-${attr}`), el.getAttribute(attr)));
  }
  newBtn.title = newBtn.ariaLabel = tr('tabs.new', 'New tab');
  privateBadge.textContent = tr('private.badge', 'Private');
  syncFrame();
  for (const b of tabsEl.querySelectorAll('.close')) labelClose(b);
  syncToolbar();
  syncStar();
  syncReader();
  syncPip();
  syncBadge();
  syncLock();
  syncUpdate();
}
window.guppy.i18n.onChange(applyLanguage);
window.guppy.i18n.get().then(applyLanguage);

const strip = $('split-strip'), splitLive = $('split-live');
let view = null, announced = null;
function drawStrip() {
  strip.hidden = !view?.shown;
  if (strip.hidden) { announced = null; splitLive.textContent = ''; return; }
  const side = view.active === view.left ? 'left' : 'right';
  if (announced !== null && announced !== side) splitLive.textContent = side === 'left' ? tr('split.paneLeft', 'Left pane active') : tr('split.paneRight', 'Right pane active');
  announced = side;
  const usable = innerWidth - SPLIT_BAR;
  const low = SPLIT_MIN / usable;
  const left = Math.min(Math.max(Math.round(usable * Math.min(Math.max(view.ratio, low), 1 - low)), SPLIT_MIN), Math.floor(usable - SPLIT_MIN));
  strip.style.gridTemplateColumns = `${left}px ${usable - left}px`;
  strip.children[0].classList.toggle('active', view.active === view.left);
  strip.children[1].classList.toggle('active', view.active === view.right);
}
const onSplit = (s) => { view = s; drawStrip(); };
window.addEventListener('resize', () => { window.guppy.split.state().then(onSplit); tabsEl.querySelector('.tab.active')?.scrollIntoView({ inline: 'nearest' }); });
window.guppy.split.onUpdate(onSplit);
window.guppy.split.state().then(onSplit);
window.guppy.tabs.onUpdate(onTabs);
window.guppy.tabs.list().then(onTabs);
document.documentElement.dataset.ready = 'true';
