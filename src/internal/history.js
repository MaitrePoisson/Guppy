const groups = document.getElementById('groups');
const empty = document.getElementById('empty');
const filter = document.getElementById('filter');
const clearBtn = document.getElementById('clear');

const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function dayLabel(ts) {
  const now = Date.now();
  if (dayKey(ts) === dayKey(now)) return t('history.today');
  if (dayKey(ts) === dayKey(now - 86400000)) return t('history.yesterday'); // shortcut: DST makes a day 23/25 h long, the one-day offset is ignored
  return new Date(ts).toLocaleDateString(document.documentElement.lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

function row(h) {
  const li = document.createElement('li');
  li.className = 'bm hist';
  const a = document.createElement('a');
  a.className = 'open';
  a.href = h.url;
  a.title = h.url;
  const name = document.createElement('span');
  name.textContent = h.title;
  const u = document.createElement('small');
  u.textContent = `${new Date(h.visitedAt).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' })} · ${h.url}`;
  a.append(name, u);
  a.addEventListener('click', (e) => { e.preventDefault(); window.guppyInternal.history.open(h.id); });
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = '\u00d7';
  del.title = del.ariaLabel = t('history.remove');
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
  empty.textContent = filter.value.trim() ? t('history.noResults') : t('history.empty');
  empty.hidden = items.length > 0;
}

filter.addEventListener('input', load);
// Two clicks (the second confirms): no native dialog in an isolated page.
let armed;
const renderClear = () => { clearBtn.textContent = t(armed ? 'history.clearConfirm' : 'history.clear'); };
clearBtn.addEventListener('click', async () => {
  if (!armed) {
    armed = setTimeout(() => { armed = null; renderClear(); }, 4000);
    renderClear();
    return;
  }
  clearTimeout(armed);
  armed = null;
  renderClear();
  await window.guppyInternal.history.clear();
  load();
});
// The filter field is left alone: the typed text survives a language change.
window.i18nReady.then(load);
window.guppyInternal.history.onChange(load);
window.onLanguage(() => { renderClear(); load(); });
