const api = window.guppyInternal.settings;
const home = document.getElementById('homepage');
const restore = document.getElementById('restore');
const status = document.getElementById('status');

function show(msg, bad) {
  status.textContent = msg;
  status.classList.toggle('bad', !!bad);
}

// Le main valide ; en cas de refus on remet l'affichage sur la valeur réellement enregistrée.
async function save(patch) {
  try {
    render(await api.set(patch));
    show('Enregistré.');
  } catch {
    render(await api.get());
    show('Valeur refusée : saisissez guppy://home ou une adresse http(s) complète.', true);
  }
}

function render(s) {
  for (const r of document.querySelectorAll('input[name=engine]')) r.checked = r.value === s.searchEngine;
  home.value = s.homepage;
  restore.checked = s.restoreTabs;
}

for (const r of document.querySelectorAll('input[name=engine]')) {
  r.addEventListener('change', () => save({ searchEngine: r.value }));
}
restore.addEventListener('change', () => save({ restoreTabs: restore.checked }));
document.getElementById('home-form').addEventListener('submit', (e) => {
  e.preventDefault();
  save({ homepage: home.value.trim() });
});
document.getElementById('home-reset').addEventListener('click', () => save({ homepage: 'guppy://home' }));
api.get().then(render);
