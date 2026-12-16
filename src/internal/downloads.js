const list = document.getElementById('list');
const empty = document.getElementById('empty');
const api = window.guppyInternal.downloads;
const rows = new Map(); // id -> { li, ... }: a row is updated in place so the focus and a click in progress survive the live refresh

const lang = () => document.documentElement.lang;
const size = (n) => {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < 3) { v /= 1024; i++; }
  return `${new Intl.NumberFormat(lang(), { maximumFractionDigits: i ? 1 : 0 }).format(v)} ${['B', 'KB', 'MB', 'GB'][i]}`;
};
const host = (u) => { try { return new URL(u).hostname || u; } catch { return u; } };

// Buttons are created once per row; only their label, visibility and disabled state change.
const BUTTONS = [
  ['toggle', async (e) => (e.state === 'progressing' ? api.pause(e.id) : api.resume(e.id))],
  ['cancel', (e) => api.cancel(e.id)],
  ['open', (e) => api.open(e.id)],
  ['showInFolder', (e) => api.showInFolder(e.id)],
  ['remove', (e) => api.remove(e.id)],
];

function create(e) {
  const li = document.createElement('li');
  li.className = 'bm dl';
  const info = document.createElement('div');
  info.className = 'open';
  const name = document.createElement('span');
  name.id = `n-${e.id}`;
  const meta = document.createElement('small');
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-labelledby', name.id);
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const fill = document.createElement('div');
  bar.append(fill);
  const status = document.createElement('small');
  status.className = 'status';
  info.append(name, meta, bar, status);
  const acts = document.createElement('div');
  acts.className = 'acts';
  const buttons = {};
  let current = e;
  for (const [key, run] of BUTTONS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.act = key;
    b.setAttribute('aria-describedby', name.id);
    b.addEventListener('click', async () => { await run(current); load(); });
    buttons[key] = b;
    acts.append(b);
  }
  li.append(info, acts);
  return { li, name, meta, bar, fill, status, buttons, set: (v) => { current = v; } };
}

function update(r, e) {
  r.set(e);
  const pct = e.state === 'completed' ? 100 : e.totalBytes > 0 ? Math.min(100, Math.floor((e.receivedBytes / e.totalBytes) * 100)) : null;
  r.li.dataset.state = e.state;
  r.name.textContent = e.name;
  r.li.title = e.url;
  const sizeText = e.state === 'completed' || e.totalBytes <= 0 ? size(e.state === 'completed' ? e.totalBytes || e.receivedBytes : e.receivedBytes) : `${size(e.receivedBytes)} / ${size(e.totalBytes)}`;
  r.meta.textContent = `${host(e.url)} · ${sizeText} · ${new Date(e.startedAt).toLocaleString(lang(), { dateStyle: 'medium', timeStyle: 'short' })}`;
  if (pct === null) { r.bar.removeAttribute('aria-valuenow'); r.fill.style.width = '0'; } else { r.bar.setAttribute('aria-valuenow', String(pct)); r.fill.style.width = `${pct}%`; }
  r.status.textContent = [t(`downloads.state.${e.state}`), pct === null ? '' : `${pct}%`, e.missing ? t('downloads.missing') : ''].filter(Boolean).join(' · ');
  const show = { toggle: e.state === 'progressing' || e.resumable, cancel: e.live, open: e.state === 'completed', showInFolder: e.state === 'completed', remove: !e.live };
  for (const [k, b] of Object.entries(r.buttons)) {
    b.hidden = !show[k];
    b.disabled = e.missing && (k === 'open' || k === 'showInFolder');
    b.textContent = k === 'toggle' ? t(e.state === 'progressing' ? 'downloads.pause' : 'downloads.resume') : t(`downloads.${k}`);
  }
}

async function load() {
  const items = await api.list();
  const ids = new Set(items.map((e) => e.id));
  for (const [id, r] of rows) if (!ids.has(id)) { r.li.remove(); rows.delete(id); }
  items.forEach((e, i) => {
    let r = rows.get(e.id);
    if (!r) rows.set(e.id, r = create(e));
    update(r, e);
    if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] ?? null);
  });
  empty.hidden = items.length > 0;
}

api.onChange(load);
// A file deleted from the disk is not announced: look again when the page comes back in front.
window.addEventListener('focus', load);
window.i18nReady.then(load);
window.onLanguage(load);
