// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const api = window.guppyInternal.skins;
const $ = (id) => document.getElementById(id);
const grid = $('skins'), editor = $('editor'), nameField = $('name'), veil = $('veil'), accent = $('accent'), file = $('image');
const errorBox = $('error'), resultBox = $('result');
const MAX_IMAGE = 1.5 * 1024 * 1024;
const MAX_SIDE = 1920;

let themes = [];
let active = null;
let draft = null;
let armed = null;

const builtinName = (id) => ({ ocean: t('themes.builtin.ocean'), dunes: t('themes.builtin.dunes'), forest: t('themes.builtin.forest'), dusk: t('themes.builtin.dusk') })[id] ?? id;
const nameOf = (theme) => (theme.builtin ? builtinName(theme.name) : theme.name);

async function run(call) {
  errorBox.textContent = resultBox.textContent = '';
  try { await call(); } catch { errorBox.textContent = t('themes.failed'); }
  await load();
}

function dot(color) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const circle = document.createElementNS(ns, 'circle');
  svg.setAttribute('class', 'dot');
  svg.setAttribute('viewBox', '0 0 2 2');
  svg.setAttribute('aria-hidden', 'true');
  for (const [key, value] of Object.entries({ cx: '1', cy: '1', r: '1', fill: color })) circle.setAttribute(key, value);
  svg.append(circle);
  return svg;
}

function button(label, cls, act, onclick) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: label });
  b.dataset.act = act;
  b.addEventListener('click', onclick);
  return b;
}

function card(theme) {
  const id = theme?.id ?? null;
  const li = document.createElement('li');
  li.className = 'skin';
  li.dataset.id = id ?? '';
  li.setAttribute('aria-current', String(active === id));
  const shot = document.createElement(theme?.image ? 'img' : 'span');
  shot.className = 'shot';
  if (theme?.image) { shot.src = theme.image; shot.alt = ''; }
  const info = document.createElement('div');
  info.className = 'skin-info';
  const title = document.createElement('b');
  const label = theme ? nameOf(theme) : t('themes.default');
  if (theme) title.append(dot(theme.accent));
  title.append(Object.assign(document.createElement('span'), { textContent: label }));
  const use = button(active === id ? t('themes.used') : t('themes.use'), active === id ? 'btn-primary btn-sm' : 'btn-secondary btn-sm', 'use', () => run(() => api.apply(id)));
  use.setAttribute('aria-label', `${use.textContent}: ${label}`);
  info.append(title, use);
  li.append(shot, info);
  if (theme && !theme.builtin) {
    const acts = document.createElement('div');
    acts.className = 'skin-acts';
    acts.append(
      button(t('themes.edit'), 'btn-ghost btn-sm', 'edit', () => open(theme)),
      button(t('themes.export'), 'btn-ghost btn-sm', 'export', () => run(async () => { const r = await api.export(theme.id); if (r.status === 'ok') resultBox.textContent = t('themes.exported'); else if (r.status !== 'canceled') throw new Error(); })),
      button(armed === id ? t('settings.confirm') : t('bookmarks.delete'), armed === id ? 'btn-danger btn-sm' : 'btn-ghost btn-sm', 'delete', () => {
        if (armed === id) { armed = null; return run(() => api.remove(id)); }
        armed = id;
        render();
        grid.querySelector(`[data-id="${id}"] [data-act=delete]`).focus();
      }),
    );
    li.append(acts);
  }
  return li;
}

function render() {
  grid.replaceChildren(card(null), ...themes.map(card));
}

async function load() {
  ({ themes, active } = await api.list());
  render();
}

const chosenMode = () => editor.querySelector('input[name=mode]:checked').value;

function preview() {
  Object.assign(draft, { name: nameField.value, veil: Number(veil.value), accent: accent.value, mode: chosenMode() });
  document.documentElement.dataset.theme = draft.mode;
  window.guppySkin?.preview(draft);
  $('image-remove').hidden = !draft.image;
}

function open(theme) {
  draft = theme ? { ...theme } : { id: '', name: '', mode: document.documentElement.dataset.theme || 'light', accent: '#08605a', veil: 60, image: null };
  nameField.value = draft.name;
  veil.value = draft.veil;
  accent.value = draft.accent;
  editor.querySelector(`input[name=mode][value="${draft.mode}"]`).checked = true;
  file.value = '';
  editor.hidden = false;
  preview();
  nameField.focus();
}

function close() {
  editor.hidden = true;
  draft = null;
  window.guppySkin?.restore();
}

async function shrink(source) {
  const bitmap = await createImageBitmap(source);
  let side = Math.min(MAX_SIDE, Math.max(bitmap.width, bitmap.height));
  for (let quality = 0.86; ; quality -= 0.12) {
    const scale = side / Math.max(bitmap.width, bitmap.height);
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) });
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const data = canvas.toDataURL('image/jpeg', Math.max(0.5, quality));
    if (data.length <= MAX_IMAGE) return data;
    side = Math.round(side * 0.8);
  }
}

file.addEventListener('change', async () => {
  if (!file.files[0]) return;
  errorBox.textContent = '';
  try {
    const image = await shrink(file.files[0]);
    if (draft) { draft.image = image; preview(); }
  } catch { errorBox.textContent = t('themes.badImage'); }
});
$('image-remove').addEventListener('click', () => { draft.image = null; file.value = ''; preview(); });
editor.addEventListener('input', (e) => { if (e.target !== file) preview(); });
editor.addEventListener('submit', (e) => {
  e.preventDefault();
  preview();
  const theme = draft;
  run(async () => { await api.save(theme); editor.hidden = true; draft = null; window.guppySkin?.restore(); });
});
$('cancel').addEventListener('click', close);
$('create').addEventListener('click', () => open(null));
$('import').addEventListener('click', () => run(async () => {
  const r = await api.import();
  if (r.status === 'ok') resultBox.textContent = t('themes.imported');
  else if (r.status === 'invalid') errorBox.textContent = t('themes.invalid');
}));
const appearance = $('appearance');
const showAppearance = () => {
  const mode = document.documentElement.dataset.theme || 'light';
  appearance.querySelector(`input[value="${mode}"]`).checked = true;
};
new MutationObserver(showAppearance).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
showAppearance();
appearance.addEventListener('change', (e) => run(() => window.guppyInternal.settings.set({ theme: e.target.value })));
window.i18nReady.then(load);
window.onLanguage(render);
