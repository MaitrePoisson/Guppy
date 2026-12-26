// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
const api = window.guppyClip;
const collapse = document.getElementById('collapse');
const show = (panel) => {
  document.querySelector('.panel').classList.toggle('collapsed', panel.collapsed);
  const label = window.t(panel.collapsed ? 'clip.expand' : 'clip.collapse');
  collapse.setAttribute('aria-expanded', String(!panel.collapsed));
  collapse.title = collapse.ariaLabel = label;
  document.getElementById('chevron').setAttribute('href', `../theme/icons.svg#i-${panel.collapsed ? 'down' : 'up'}`);
};
collapse.addEventListener('click', () => api.collapse(collapse.getAttribute('aria-expanded') === 'true').then(show));
document.getElementById('close').addEventListener('click', () => api.close());
const store = window.guppyInternal.clip;
const $ = (id) => document.getElementById(id);
let items = [];
let selected = null;
let timer;

const inert = (fragment) => {
  for (const img of fragment.querySelectorAll('img')) img.replaceWith(img.alt);
  for (const link of fragment.querySelectorAll('a')) link.replaceWith(...link.childNodes);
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
  if (!item) return $('view').replaceChildren();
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
