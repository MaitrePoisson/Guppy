// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
const api = window.guppyClip;
const $ = (id) => document.getElementById(id);
const collapse = document.getElementById('collapse');
let panel;
const show = (next) => {
  panel = next;
  document.querySelector('.panel').classList.toggle('collapsed', panel.collapsed);
  const label = window.t(panel.collapsed ? 'clip.expand' : 'clip.collapse');
  collapse.setAttribute('aria-expanded', String(!panel.collapsed));
  collapse.title = collapse.ariaLabel = label;
  document.getElementById('chevron').setAttribute('href', `../theme/icons.svg#i-${panel.collapsed ? 'down' : 'up'}`);
};
collapse.addEventListener('click', () => api.collapse(collapse.getAttribute('aria-expanded') === 'true').then(show));
document.getElementById('close').addEventListener('click', () => api.close());
const STEP = 16;
const BIG_STEP = 64;
let queue = Promise.resolve();
const run = (call) => { queue = queue.then(call).then(show, () => {}); };
let frame = 0;
let aim;
const aimAt = (call) => {
  aim = call;
  frame ||= requestAnimationFrame(() => { frame = 0; run(aim); });
};

const drag = (handle, apply) => {
  let from = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    from = { x: e.screenX, y: e.screenY, panel };
    handle.classList.add('dragging');
    api.get().then((now) => { if (from) from.panel = now; });
  });
  handle.addEventListener('pointermove', (e) => {
    if (from) aimAt(() => apply(from.panel, e.screenX - from.x, e.screenY - from.y));
  });
  const end = () => { from = null; handle.classList.remove('dragging'); };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, end);
};
drag($('bar'), (p, dx, dy) => api.move(p.x + dx, p.y + dy));
drag($('grip'), (p, dx, dy) => api.resize(p.width + dx, p.height + dy));

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
$('bar').addEventListener('keydown', (e) => {
  const arrow = ARROWS[e.key];
  if (!arrow || e.target !== e.currentTarget || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  const [dx, dy] = arrow.map((n) => n * (e.shiftKey ? BIG_STEP : STEP));
  run(async () => {
    const now = await api.get();
    return e.altKey ? api.resize(now.width + dx, now.height + dy) : api.move(now.x + dx, now.y + dy);
  });
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); api.blur(); }
});

const store = window.guppyInternal.clip;
let items = [];
let selected = null;
let timer;

const inert = (fragment) => {
  for (const img of fragment.querySelectorAll('img')) img.replaceWith(img.alt);
  for (const link of fragment.querySelectorAll('a')) {
    const href = link.getAttribute('href');
    link.replaceWith(...link.childNodes, ...(href && href !== link.textContent ? [` (${href})`] : []));
  }
  return fragment;
};

const node = (tag, text, className) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
};

const notice = (text) => {
  $('status').textContent = text;
  clearTimeout(timer);
  timer = setTimeout(() => { $('status').textContent = ''; }, 2000);
};

const render = () => {
  const inside = $('content').contains(document.activeElement);
  const onPill = $('items').contains(document.activeElement);
  $('empty').hidden = items.length > 0;
  $('content').hidden = items.length === 0;
  const item = items.find((i) => i.id === selected);
  $('items').replaceChildren(...items.map((i) => {
    const pill = node('button', i.title || i.url, 'pill');
    pill.type = 'button';
    pill.setAttribute('role', 'option');
    pill.setAttribute('aria-selected', String(i === item));
    pill.title = i.title || i.url;
    pill.addEventListener('click', () => { selected = i.id; render(); });
    return pill;
  }));
  if (onPill) [...$('items').children].find((pill) => pill.getAttribute('aria-selected') === 'true')?.focus();
  if (!item) {
    if (inside) $('bar').focus();
    return $('view').replaceChildren();
  }
  const body = node('div', '', 'clip-body');
  body.append(inert(window.guppySanitize(item.html, item.url)));
  $('view').replaceChildren(node('h2', item.title || item.url, 'clip-title'), node('p', item.url, 'clip-url'), body, ...(item.truncated ? [node('p', window.t('clip.truncated'), 'clip-url')] : []));
  $('view').scrollTop = 0;
};

const refresh = async (prefer) => {
  items = await store.list();
  selected = [prefer, selected].find((id) => items.some((i) => i.id === id)) ?? items[0]?.id;
  render();
};

$('copy').addEventListener('click', () => selected && store.copy(selected).then(() => notice(window.t('clip.toast.copied')), () => notice(window.t('clip.toast.failed'))));
$('unpin').addEventListener('click', () => selected && store.remove(selected));
store.onChange((id) => refresh(id));

window.i18nReady.then(async () => {
  show(await api.get());
  await refresh();
});
