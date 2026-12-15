const groups = document.getElementById('groups');
const empty = document.getElementById('empty');
const filter = document.getElementById('filter');
const clearBtn = document.getElementById('clear');

const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function dayLabel(t) {
  const now = Date.now();
  if (dayKey(t) === dayKey(now)) return "Aujourd'hui";
  if (dayKey(t) === dayKey(now - 86400000)) return 'Hier'; // shortcut: heure d'été = jour de 23/25 h, écart d'un jour négligé
  return new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function row(h) {
  const li = document.createElement('li');
  li.className = 'bm hist';
  const a = document.createElement('a');
  a.className = 'open';
  a.href = h.url;
  a.title = h.url;
  const t = document.createElement('span');
  t.textContent = h.title;
  const u = document.createElement('small');
  u.textContent = `${new Date(h.visitedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} · ${h.url}`;
  a.append(t, u);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.history.open(h.id); });
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '×';
  del.title = del.ariaLabel = 'Supprimer cette entrée';
  del.addEventListener('click', async () => { await window.guppyInternal.history.remove(h.id); load(); });
  li.append(a, del);
  return li;
}

async function load() {
  const items = await window.guppyInternal.history.list(filter.value);
  const sections = [];
  let last;
  for (const h of items) { // déjà du plus récent au plus ancien
    const label = dayLabel(h.visitedAt);
    if (label !== last) {
      const sec = document.createElement('section');
      const h2 = document.createElement('h2');
      h2.className = 'day';
      h2.textContent = label;
      const ul = document.createElement('ul');
      ul.className = 'bm-list';
      sec.append(h2, ul);
      sections.push(sec);
      last = label;
    }
    sections.at(-1).querySelector('ul').append(row(h));
  }
  groups.replaceChildren(...sections);
  empty.textContent = filter.value.trim() ? 'Aucun résultat.' : 'Aucune page visitée.';
  empty.hidden = items.length > 0;
}

filter.addEventListener('input', load);
// Deux clics (le second confirme) : pas de dialogue natif dans une page isolée.
let armed;
clearBtn.addEventListener('click', async () => {
  if (!armed) {
    clearBtn.textContent = 'Confirmer : tout effacer ?';
    armed = setTimeout(() => { armed = null; clearBtn.textContent = "Vider l'historique"; }, 4000);
    return;
  }
  clearTimeout(armed);
  armed = null;
  clearBtn.textContent = "Vider l'historique";
  await window.guppyInternal.history.clear();
  load();
});
load();
