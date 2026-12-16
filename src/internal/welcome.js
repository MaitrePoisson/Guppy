// Choosing a language only previews it in this page (i18n:get(lang), nothing stored);
// validating (button or Enter) is the only moment the language is stored; then the tab goes to the configured home page.
const api = window.guppyInternal;
const form = document.getElementById('form');
const langs = document.getElementById('langs');

window.i18nReady.then(async () => {
  const d = await api.i18n.get(); // effective language: the system's until a choice is made
  for (const l of d.languages) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'lang', value: l.code, checked: l.code === d.lang });
    label.append(input, l.name); // native name, never translated
    langs.append(label);
  }
  langs.querySelector('input:checked')?.focus();
});

window.onLanguage((lang) => { const r = langs.querySelector(`input[value="${lang}"]`); if (r) r.checked = true; }); // changed elsewhere (settings): follow it, Continue must not overwrite it
langs.addEventListener('change', async (e) => { window.i18nPreview(await api.i18n.get(e.target.value)); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const lang = langs.querySelector('input:checked').value;
  const { homepage } = await api.settings.set({ language: lang });
  await api.openUrl(homepage);
});
