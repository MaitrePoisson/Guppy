// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const api = window.guppyInternal;
const form = document.getElementById('form');
const langs = document.getElementById('langs');
const steps = [...form.querySelectorAll('.step')];
const dots = [...form.querySelectorAll('.dots i')];
const brand = document.querySelector('.brand');
const back = document.getElementById('back');
const next = document.getElementById('continue');
const skip = document.getElementById('skip');
const importStatus = document.getElementById('import-status');
const SWITCHES = ['adblockEnabled', 'restoreTabs', 'bookmarksBar'];
let current = 0;
let stored = null;

const chosen = (name) => form.querySelector(`input[name=${name}]:checked`)?.value;

function label() {
  const last = current === steps.length - 1;
  next.dataset.i18n = last ? 'welcome.start' : 'welcome.continue';
  next.textContent = t(next.dataset.i18n);
}

function show(index) {
  current = index;
  steps.forEach((step, i) => { step.hidden = i !== index; });
  dots.forEach((dot, i) => dot.classList.toggle('on', i <= index));
  brand.hidden = index > 0;
  back.hidden = index === 0;
  skip.hidden = index === steps.length - 1;
  label();
  (steps[index].querySelector('input:checked') || next).focus();
}

async function finish() {
  if (!stored) return;
  const patch = { language: chosen('lang'), searchEngine: chosen('engine') };
  for (const id of SWITCHES) patch[id] = document.getElementById(id).checked;
  if (patch.bookmarksBar === stored.bookmarksBar) delete patch.bookmarksBar;
  if (chosen('theme') !== stored.theme) patch.theme = chosen('theme');
  const { homepage } = await api.settings.set(patch);
  await api.openUrl(homepage);
}

window.i18nReady.then(async () => {
  const [d, settings] = await Promise.all([api.i18n.get(), api.settings.get()]);
  for (const l of d.languages) {
    const option = document.createElement('label');
    option.className = 'check-row';
    const input = Object.assign(document.createElement('input'), { type: 'radio', className: 'check', name: 'lang', value: l.code, checked: l.code === d.lang });
    option.append(input, l.name);
    langs.append(option);
  }
  for (const [name, value] of [['engine', settings.searchEngine], ['theme', settings.theme]]) {
    const input = form.querySelector(`input[name=${name}][value="${value}"]`);
    if (input) input.checked = true;
  }
  for (const id of SWITCHES) document.getElementById(id).checked = settings[id];
  stored = settings;
  dots[0].classList.add('on');
  langs.querySelector('input:checked')?.focus();
});

window.onLanguage((lang) => { const r = langs.querySelector(`input[value="${lang}"]`); if (r) r.checked = true; label(); });
langs.addEventListener('change', async (e) => { window.i18nPreview(await api.i18n.get(e.target.value)); label(); });
form.addEventListener('change', (e) => { if (e.target.name === 'theme') document.documentElement.dataset.theme = e.target.value; });
back.addEventListener('click', () => show(current - 1));
skip.addEventListener('click', finish);
api.browsers.list().then((browsers) => {
  for (const { id, name } of browsers) {
    const tile = Object.assign(document.createElement('button'), { type: 'button', className: 'tile' });
    tile.dataset.browser = id;
    const label = document.createElement('span');
    const hint = document.createElement('small');
    const write = () => { label.textContent = t('import.from', { name }); hint.textContent = t('import.hint'); };
    write();
    window.onLanguage(write);
    tile.append(label, hint);
    tile.addEventListener('click', async () => {
      tile.disabled = true;
      const result = await api.browsers.import(id).catch(() => ({ status: 'error' }));
      const message = { ok: 'import.ok', partial: 'import.partial' }[result.status] ?? 'import.error';
      importStatus.textContent = t(message, { ...result, name });
      tile.disabled = false;
    });
    document.getElementById('import-browsers').append(tile);
  }
}).catch(() => {});
document.getElementById('import').addEventListener('click', async () => {
  const result = await api.bookmarks.import().catch(() => ({ status: 'invalid' }));
  if (result.status === 'canceled') return;
  importStatus.textContent = result.status === 'invalid' ? t('bookmarks.importInvalid') : t('bookmarks.importResult', result);
});
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (current < steps.length - 1) show(current + 1);
  else finish();
});
