// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const api = window.guppyInternal;
const form = document.getElementById('form');
const langs = document.getElementById('langs');

window.i18nReady.then(async () => {
  const d = await api.i18n.get();
  for (const l of d.languages) {
    const label = document.createElement('label');
    label.className = 'check-row';
    const input = Object.assign(document.createElement('input'), { type: 'radio', className: 'check', name: 'lang', value: l.code, checked: l.code === d.lang });
    label.append(input, l.name);
    langs.append(label);
  }
  langs.querySelector('input:checked')?.focus();
});

window.onLanguage((lang) => { const r = langs.querySelector(`input[value="${lang}"]`); if (r) r.checked = true; });
langs.addEventListener('change', async (e) => { window.i18nPreview(await api.i18n.get(e.target.value)); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const lang = langs.querySelector('input:checked').value;
  const { homepage } = await api.settings.set({ language: lang });
  await api.openUrl(homepage);
});
