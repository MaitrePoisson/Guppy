const api = window.guppyInternal.settings;
const home = document.getElementById('homepage');
const restore = document.getElementById('restore');
const status = document.getElementById('status');

const autoUpdate = document.getElementById('autoUpdate');
const discard = document.getElementById('discard');
const language = document.getElementById('language');
let last = null; // [key, bad]: the status message is retranslated when the language changes

function show(key, bad) {
  last = key && [key, !!bad];
  status.textContent = key ? t(key) : '';
  status.classList.toggle('bad', !!bad);
}

// Main validates; on refusal the display is reset to the value actually stored.
async function save(patch) {
  try {
    render(await api.set(patch));
    show('settings.saved');
  } catch {
    render(await api.get());
    show('settings.rejected', true);
  }
}

function render(s) {
  for (const r of document.querySelectorAll('input[name=engine]')) r.checked = r.value === s.searchEngine;
  home.value = s.homepage;
  restore.checked = s.restoreTabs;
  autoUpdate.checked = s.autoUpdate;
  discard.value = s.discardAfterMinutes;
}

for (const r of document.querySelectorAll('input[name=engine]')) {
  r.addEventListener('change', () => save({ searchEngine: r.value }));
}
restore.addEventListener('change', () => save({ restoreTabs: restore.checked }));
autoUpdate.addEventListener('change', () => save({ autoUpdate: autoUpdate.checked }));
document.getElementById('home-form').addEventListener('submit', (e) => {
  e.preventDefault();
  save({ homepage: home.value.trim() });
});
document.getElementById('home-reset').addEventListener('click', () => save({ homepage: 'guppy://home' }));
discard.addEventListener('change', () => save({ discardAfterMinutes: discard.valueAsNumber }));
language.addEventListener('change', () => save({ language: language.value }));
api.get().then(render);
// The select lists the languages by native name; its value follows the effective language.
window.i18nReady.then(async () => {
  const d = await window.guppyInternal.i18n.get();
  for (const l of d.languages) language.add(new Option(l.name, l.code));
  language.value = d.lang;
});
window.onLanguage((lang) => { language.value = lang; if (last) show(...last); });
