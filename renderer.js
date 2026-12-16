// Interface: tab bar and navigation bar with omnibox.
let msgs = {}; // messages of the current language; until they load, the English text of the HTML/code stays
const tr = (key, fallback) => msgs[key] ?? fallback;
const tabbar = document.getElementById('tabbar');
const tabsEl = Object.assign(document.createElement('div'), { id: 'tabs' });
const newBtn = Object.assign(document.createElement('button'), { id: 'newtab', title: 'New tab', ariaLabel: 'New tab' });
newBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
newBtn.onclick = () => window.guppy.tabs.create();
tabbar.append(tabsEl, newBtn);

const CLOSE_SVG = '<svg viewBox="0 0 16 16" width="10" height="10"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const els = new Map(); // id → tab element (reused from one update to the next)

const labelClose = (b) => { b.title = b.ariaLabel = tr('tabs.close', 'Close tab'); };

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.dataset.id = id;
  el.innerHTML = '<span class="spinner"></span><img class="favicon" alt=""><span class="title"></span><button class="close"></button>';
  el.querySelector('.close').innerHTML = CLOSE_SVG;
  labelClose(el.querySelector('.close'));
  el.querySelector('.favicon').onerror = (e) => { e.target.hidden = true; };
  el.addEventListener('click', () => window.guppy.tabs.activate(id));
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
  el.addEventListener('auxclick', (e) => { if (e.button === 1) window.guppy.tabs.close(id); });
  el.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); window.guppy.tabs.close(id); });
  return el;
}

function render(list) {
  const ids = new Set(list.map((t) => t.id));
  for (const [id, el] of els) if (!ids.has(id)) { el.remove(); els.delete(id); }
  list.forEach((t, i) => {
    let el = els.get(t.id);
    if (!el) { el = makeTab(t.id); els.set(t.id, el); }
    if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null);
    el.classList.toggle('active', t.active);
    if (t.active) el.scrollIntoView({ inline: 'nearest' }); // the bar overflows beyond ~20 tabs
    el.classList.toggle('loading', t.loading);
    el.title = t.title;
    el.querySelector('.title').textContent = t.title;
    const img = el.querySelector('.favicon');
    if (img.getAttribute('src') !== (t.favicon || '')) { img.hidden = !t.favicon; if (t.favicon) img.src = t.favicon; else img.removeAttribute('src'); }
  });
}

// Navigation bar: state always comes from main (active tab); the renderer keeps nothing else.
const RELOAD_SVG = '<svg viewBox="0 0 16 16" width="16" height="16"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const STOP_SVG = CLOSE_SVG.replace('width="10" height="10"', 'width="16" height="16"');
const $ = (id) => document.getElementById(id);
const omnibox = $('omnibox');
let active = null; // state of the active tab
let editing = false; // the user edited the omnibox text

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
  star.ariaPressed = String(on);
  star.title = star.ariaLabel = on ? tr('toolbar.bookmarkRemove', 'Remove from bookmarks') : tr('toolbar.bookmarkAdd', 'Add to bookmarks');
}

function restoreOmnibox() { omnibox.value = active?.url || ''; editing = false; }

const onTabs = (list) => {
  const prev = active;
  render(list);
  active = list.find((t) => t.active) || null;
  if (active?.id !== prev?.id) editing = false; // tab switch: drop the pending input
  if (!editing) omnibox.value = active?.url || '';
  syncToolbar();
  syncStar();
};

for (const name of ['back', 'forward', 'home']) $(name).onclick = () => active && window.guppy.tabs.action(active.id, name);
$('star').onclick = () => active && window.guppy.bookmarks.toggle();
$('reload').onclick = () => active && window.guppy.tabs.action(active.id, active.loading ? 'stop' : 'reload');
$('menu').onclick = () => {
  const r = $('menu').getBoundingClientRect();
  window.guppy.ui.popupMenu(Math.round(r.left), Math.round(r.bottom));
};
window.guppy.ui.onFocusOmnibox(() => { omnibox.focus(); omnibox.select(); });
omnibox.addEventListener('focus', () => omnibox.select());
omnibox.addEventListener('input', () => { editing = true; });
omnibox.addEventListener('blur', () => { if (editing) restoreOmnibox(); });
omnibox.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { restoreOmnibox(); omnibox.select(); }
  else if (e.key === 'Enter') {
    const text = omnibox.value.trim();
    if (!text || !active) { restoreOmnibox(); return; }
    editing = false;
    window.guppy.tabs.navigate(active.id, text);
    omnibox.blur();
  }
});

// Translates the static markup (data-i18n-title / -aria-label / -placeholder) and the dynamic labels.
function applyLanguage({ lang, messages }) {
  msgs = messages;
  document.documentElement.lang = lang;
  for (const attr of ['title', 'aria-label', 'placeholder']) {
    for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, tr(el.getAttribute(`data-i18n-${attr}`), el.getAttribute(attr)));
  }
  newBtn.title = newBtn.ariaLabel = tr('tabs.new', 'New tab');
  for (const b of tabsEl.querySelectorAll('.close')) labelClose(b);
  syncToolbar();
  syncStar();
}
window.guppy.i18n.onChange(applyLanguage);
window.guppy.i18n.get().then(applyLanguage);

window.guppy.tabs.onUpdate(onTabs);
window.guppy.tabs.list().then(onTabs);
document.documentElement.dataset.ready = 'true';
