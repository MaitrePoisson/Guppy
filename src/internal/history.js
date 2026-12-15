const groups = document.getElementById('groups');
const empty = document.getElementById('empty');
const filter = document.getElementById('filter');
const clearBtn = document.getElementById('clear');

const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function dayLabel(t) {
  const now = Date.now();
  if (dayKey(t) === dayKey(now)) return 'Today';
  if (dayKey(t) === dayKey(now - 86400000)) return 'Yesterday'; // shortcut: DST makes a day 23/25 h long, the one-day offset is ignored
  return new Date(t).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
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
  u.textContent = `${new Date(h.visitedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} · ${h.url}`;
  a.append(t, u);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.history.open(h.id); });
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '\u00d7';
  del.title = del.ariaLabel = 'Remove this entry';
  del.addEventListener('click', async () => { await window.guppyInternal.history.remove(h.id); load(); });
  li.append(a, del);
  return li;
}

async function load() {
  const items = await window.guppyInternal.history.list(filter.value);
  const sections = [];
  let last;
  for (const h of items) { // already newest to oldest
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
  empty.textContent = filter.value.trim() ? 'No results.' : 'No pages visited.';
  empty.hidden = items.length > 0;
}

filter.addEventListener('input', load);
// Two clicks (the second confirms): no native dialog in an isolated page.
let armed;
clearBtn.addEventListener('click', async () => {
  if (!armed) {
    clearBtn.textContent = 'Confirm: clear everything?';
    armed = setTimeout(() => { armed = null; clearBtn.textContent = 'Clear history'; }, 4000);
    return;
  }
  clearTimeout(armed);
  armed = null;
  clearBtn.textContent = 'Clear history';
  await window.guppyInternal.history.clear();
  load();
});
load();
