// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const byId = (id) => document.getElementById(id);
const make = (tag, props, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
const day = (iso) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(document.documentElement.lang, { dateStyle: 'long', timeZone: 'UTC' }) : '');

function table({ title, rows }) {
  const body = make('tbody', {}, ...rows.map((row) => make('tr', {}, make('th', { scope: 'row', textContent: row.label }), make('td', {}, ...row.keys.map((key) => make('kbd', { textContent: key }))))));
  return make('table', { className: 'about-keys' }, make('caption', { textContent: title }), body);
}

function release({ version, date, sections }, first) {
  const head = make('summary', { textContent: [version, day(date)].filter(Boolean).join(' · ') });
  const parts = sections.flatMap((s) => [make('h3', { textContent: s.title }), make('ul', {}, ...s.items.map((item) => make('li', { textContent: item })))]);
  return make('details', { className: 'about-release', open: first }, head, ...parts);
}

async function render() {
  const info = await window.guppyInternal.about.info();
  byId('version').textContent = info.version;
  byId('created').textContent = day(info.created);
  byId('license').href = `https://github.com/MaitrePoisson/Guppy/blob/main/LICENSE${document.documentElement.lang === 'fr' ? '.fr' : ''}`;
  byId('shortcuts').replaceChildren(...info.shortcuts.map(table));
  byId('releases').replaceChildren(...info.releases.map((r, i) => release(r, i === 0)));
}

window.i18nReady.then(render);
window.onLanguage(render);
