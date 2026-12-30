// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const api = window.guppyInternal.settings;
const home = document.getElementById('homepage');
const restore = document.getElementById('restore');
const status = document.getElementById('status');

const autoUpdate = document.getElementById('autoUpdate');
const updateCheck = document.getElementById('update-check');
const updateStatus = document.getElementById('update-status');
const BUSY = ['checking', 'available', 'downloading', 'ready', 'installing', 'disabled'];
let update = { status: 'idle' };
const discard = document.getElementById('discard');
const memoryLimit = document.getElementById('memory-limit');
const keptList = document.getElementById('kept-list');
const keptEmpty = document.getElementById('kept-empty');
const keptHost = document.getElementById('kept-host');
const language = document.getElementById('language');
const adblockOn = document.getElementById('adblockEnabled');
const allowList = document.getElementById('allow-list');
const allowEmpty = document.getElementById('allow-empty');
const allowHost = document.getElementById('allow-host');
const blockedTotal = document.getElementById('blocked-total');
const permBody = document.getElementById('perm-body');
const KINDS = ['camera', 'microphone', 'geolocation', 'notifications'];
let sites = [];
let last = null;
let total = 0;

function show(key, bad) {
  last = key && [key, !!bad];
  status.textContent = key ? t(key) : '';
  status.classList.toggle('status-error', !!bad);
  status.classList.toggle('status-ok', !!key && !bad);
}

async function save(patch, rejected = 'settings.rejected') {
  try {
    render(await api.set(patch));
    show('settings.saved');
    return true;
  } catch {
    render(await api.get());
    show(rejected, true);
    return false;
  }
}

function showTotal() {
  blockedTotal.textContent = t('settings.adblock.total', { n: total });
}

const drops = [...document.querySelectorAll('.seg')].map((seg) => window.liquid(seg, () => seg.querySelector('.check:checked')?.closest('.seg-opt')));
const placeDrops = () => drops.forEach((place) => place());

function renderHosts(list, empty, hosts, key) {
  list.replaceChildren(...hosts.map((host) => {
    const li = document.createElement('li');
    li.className = 'list-row';
    const name = document.createElement('span');
    const remove = document.createElement('button');
    name.textContent = host;
    remove.type = 'button';
    remove.className = 'btn-secondary btn-sm';
    remove.dataset.i18n = 'settings.adblock.remove';
    remove.textContent = t('settings.adblock.remove');
    remove.setAttribute('aria-label', t('settings.adblock.removeHost', { host }));
    remove.addEventListener('click', () => save({ [key]: hosts.filter((h) => h !== host) }));
    li.append(name, remove);
    return li;
  }));
  empty.hidden = hosts.length > 0;
}

function render(s) {
  for (const r of document.querySelectorAll('input[name=engine]')) r.checked = r.value === s.searchEngine;
  for (const r of document.querySelectorAll('input[name=theme]')) r.checked = r.value === s.theme;
  home.value = s.homepage;
  restore.checked = s.restoreTabs;
  autoUpdate.checked = s.autoUpdate;
  discard.value = s.discardAfterMinutes;
  adblockOn.checked = s.adblockEnabled;
  placeDrops();
  memoryLimit.value = String(s.memoryLimitMb);
  renderHosts(allowList, allowEmpty, s.adblockAllowlist, 'adblockAllowlist');
  renderHosts(keptList, keptEmpty, s.neverSleep, 'neverSleep');
  window.guppyInternal.adblock.state().then((a) => { total = a.blocked_total; showTotal(); }, () => {});
}

function renderUpdate() {
  const { status, progress = 0, version = '', kind, checkedAt } = update;
  const time = checkedAt ? new Date(checkedAt).toLocaleTimeString(document.documentElement.lang, { hour: '2-digit', minute: '2-digit' }) : '';
  const key = {
    idle: checkedAt && 'upToDate',
    checking: 'checking',
    available: 'available',
    downloading: 'downloading',
    ready: 'ready',
    installing: 'installing',
    disabled: 'off',
  }[status];
  const cause = t(`update.error.${t(`update.error.${kind}`) === `update.error.${kind}` ? 'other' : kind}`);
  updateStatus.textContent = status === 'error'
    ? t('settings.update.status.failed', { cause })
    : key ? t(`settings.update.status.${key}`, { time, version, n: progress }) : '';
  updateStatus.setAttribute('aria-live', status === 'downloading' ? 'off' : 'polite');
  const off = BUSY.includes(status);
  updateCheck.setAttribute('aria-disabled', String(off));
}

function setUpdate(s) {
  update = s;
  renderUpdate();
}

function renderPermissions() {
  permBody.replaceChildren(...sites.map((site) => {
    const tr = document.createElement('tr');
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = site.host;
    tr.append(name);
    for (const kind of KINDS) {
      const td = document.createElement('td');
      td.textContent = t('lock.state.' + site[kind]);
      td.dataset.kind = kind;
      td.dataset.state = site[kind];
      tr.append(td);
    }
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'btn-secondary btn-sm';
    reset.textContent = t('settings.permissions.reset');
    reset.setAttribute('aria-label', t('settings.permissions.resetHost', { host: site.host }));
    reset.addEventListener('click', () => window.guppyInternal.permissions.reset(site.host).catch(() => {}));
    const td = document.createElement('td');
    td.append(reset);
    tr.append(td);
    return tr;
  }));
  document.getElementById('perm-table').hidden = !sites.length;
  clearAll.hidden = !sites.length;
  clearAll.closest('.danger-zone').hidden = !sites.length;
  document.getElementById('perm-empty').hidden = sites.length > 0;
}

async function loadPermissions() {
  sites = await window.guppyInternal.permissions.list();
  renderPermissions();
}

const clearAll = document.getElementById('perm-clear');
const dataClear = document.getElementById('data-clear');
const dataPeriod = document.getElementById('data-period');
const dataKinds = ['history', 'cookies', 'cache'].map((name) => [name, document.getElementById(`data-${name}`)]);

function disarm() {
  for (const button of [clearAll, dataClear]) {
    if (!button.dataset.armed) continue;
    delete button.dataset.armed;
    button.textContent = t(button.dataset.i18n);
  }
}

function confirmed(button, run) {
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    const armed = button.dataset.armed;
    disarm();
    if (armed) return run();
    button.dataset.armed = '1';
    button.textContent = t('settings.confirm');
  });
  button.addEventListener('blur', disarm);
}

confirmed(clearAll, () => window.guppyInternal.permissions.clear().catch(() => {}));
confirmed(dataClear, async () => {
  dataClear.disabled = true;
  try {
    await window.guppyInternal.data.clear(Object.fromEntries(dataKinds.map(([name, box]) => [name, box.checked])), dataPeriod.value);
    show('settings.data.done');
  } catch {
    show('settings.data.failed', true);
  }
  syncDataButton();
});

function syncDataButton() {
  dataClear.disabled = !dataKinds.some(([, box]) => box.checked);
}

for (const [, box] of dataKinds) box.addEventListener('change', () => { disarm(); syncDataButton(); });
dataPeriod.addEventListener('change', disarm);
document.addEventListener('click', disarm);
document.addEventListener('keydown', (e) => e.key === 'Escape' && disarm());
window.guppyInternal.permissions.onChange(() => loadPermissions().catch(() => {}));
loadPermissions().catch(() => {});

for (const r of document.querySelectorAll('input[name=engine]')) {
  r.addEventListener('change', () => save({ searchEngine: r.value }));
}
for (const r of document.querySelectorAll('input[name=theme]')) {
  r.addEventListener('change', () => save({ theme: r.value }));
}
restore.addEventListener('change', () => save({ restoreTabs: restore.checked }));
updateCheck.addEventListener('click', () => updateCheck.getAttribute('aria-disabled') !== 'true' && window.guppyInternal.update.check().then(setUpdate, () => {}));
autoUpdate.addEventListener('change', () => save({ autoUpdate: autoUpdate.checked }));
document.getElementById('home-form').addEventListener('submit', (e) => {
  e.preventDefault();
  save({ homepage: home.value.trim() });
});
document.getElementById('home-reset').addEventListener('click', () => save({ homepage: 'guppy://home' }));
adblockOn.addEventListener('change', () => save({ adblockEnabled: adblockOn.checked }));
document.getElementById('allow-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const host = allowHost.value.trim();
  if (!host) return;
  const list = (await api.get()).adblockAllowlist;
  if (await save({ adblockAllowlist: [...list, host] }, 'settings.adblock.invalid')) allowHost.value = '';
});
discard.addEventListener('change', () => save({ discardAfterMinutes: discard.valueAsNumber }));
memoryLimit.addEventListener('change', () => save({ memoryLimitMb: Number(memoryLimit.value) }));
document.getElementById('kept-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const host = keptHost.value.trim();
  if (!host) return;
  const list = (await api.get()).neverSleep;
  if (await save({ neverSleep: [...list, host] }, 'settings.adblock.invalid')) keptHost.value = '';
});
language.addEventListener('change', () => save({ language: language.value }));
const cats = [...document.querySelectorAll('.cats a')];
const placeCat = window.liquid(document.querySelector('.cats'), () => document.querySelector('.cats a[aria-current]'));
const mark = (link) => {
  cats.forEach((a) => (a === link ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  placeCat();
};
const sections = cats.map((a) => document.querySelector(a.getAttribute('href')));
const bar = document.querySelector('.cats');
let chosen = false;

function follow() {
  if (chosen) return;
  const line = bar.getBoundingClientRect().bottom + 48;
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  const reached = sections.filter((section) => section.getBoundingClientRect().top <= line).length;
  mark(cats[atEnd ? cats.length - 1 : Math.max(0, reached - 1)]);
}

cats.forEach((a, i) => a.addEventListener('click', (e) => {
  e.preventDefault();
  chosen = true;
  mark(a);
  sections[i].scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}));
for (const type of ['wheel', 'touchstart', 'mousedown', 'keydown']) {
  document.addEventListener(type, (e) => { if (!bar.contains(e.target)) chosen = false; }, { passive: true });
}
window.addEventListener('scroll', follow, { passive: true });
mark(cats[0]);
const defaultStatus = document.getElementById('default-status');
const defaultChoose = document.getElementById('default-choose');
let isDefault = null;

function renderDefault() {
  if (isDefault === null) return;
  defaultStatus.textContent = t(isDefault ? 'settings.default.yes' : 'settings.default.no');
  defaultChoose.hidden = isDefault;
}

function loadDefault() {
  window.guppyInternal.defaultBrowser.get().then((value) => { isDefault = value; renderDefault(); }, () => {});
}

defaultChoose.addEventListener('click', () => window.guppyInternal.defaultBrowser.choose().catch(() => show('settings.default.failed', true)));
window.addEventListener('focus', loadDefault);
document.addEventListener('visibilitychange', () => document.hidden || loadDefault());
window.i18nReady.then(loadDefault);

const past = document.getElementById('history');
const pastList = document.getElementById('history-list');
const pastStatus = document.getElementById('history-status');
let pastRun = 0;

const plain = (text) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').replace(/(^|[\s(])\*([^*\s](?:[^*]*[^*\s])?)\*/g, '$1$2');

function notesNodes(markdown) {
  const nodes = [];
  let list = null;
  let open = null;
  for (const line of markdown.split('\n')) {
    const title = /^#{2,4} (.*)/.exec(line);
    const item = /^\s*[-*] (.*)/.exec(line);
    if (title || !line.trim()) {
      list = open = null;
      if (title) nodes.push(Object.assign(document.createElement('h4'), { textContent: plain(title[1]) }));
    } else if (item) {
      if (!list) nodes.push(list = document.createElement('ul'));
      list.append(open = Object.assign(document.createElement('li'), { textContent: plain(item[1]) }));
    } else if (open) {
      open.textContent += ` ${plain(line.trim())}`;
    } else {
      list = null;
      nodes.push(open = Object.assign(document.createElement('p'), { textContent: plain(line.trim()) }));
    }
  }
  return nodes;
}

function releaseNode(release) {
  const node = document.createElement('details');
  node.className = 'release';
  const date = release.date ? new Date(release.date).toLocaleDateString(document.documentElement.lang) : '';
  const mark = release.installed ? t('settings.update.historyInstalled') : '';
  node.append(Object.assign(document.createElement('summary'), { textContent: [release.version, date, mark].filter(Boolean).join(' \u00b7 ') }));
  if (!release.translated) node.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: t('settings.update.historyUntranslated') }));
  node.append(...notesNodes(release.notes));
  return node;
}

async function loadHistory() {
  const run = ++pastRun;
  pastStatus.textContent = t('settings.update.historyLoading');
  pastList.replaceChildren();
  try {
    const releases = await window.guppyInternal.update.history();
    if (run !== pastRun) return;
    pastStatus.textContent = releases.length ? '' : t('settings.update.historyEmpty');
    pastList.replaceChildren(...releases.map(releaseNode));
  } catch {
    if (run === pastRun) pastStatus.textContent = t('settings.update.historyError');
  }
}

past.addEventListener('toggle', () => { if (past.open && !pastList.childElementCount) loadHistory(); });
document.getElementById('welcome-again').addEventListener('click', () => window.guppyInternal.openUrl('guppy://welcome'));
api.get().then(render);
window.guppyInternal.update.onState(setUpdate);
window.guppyInternal.update.get().then(setUpdate, () => {});
api.onChange(render);
window.i18nReady.then(async () => {
  const d = await window.guppyInternal.i18n.get();
  for (const l of d.languages) language.add(new Option(l.name, l.code));
  language.value = d.lang;
});
window.onLanguage((lang) => { language.value = lang; if (last) show(...last); showTotal(); disarm(); renderPermissions(); renderUpdate(); renderDefault(); pastList.replaceChildren(); if (past.open) loadHistory(); });

const importButtons = document.getElementById('import-browsers');
const importResult = document.getElementById('import-result');

window.guppyInternal.browsers.list().then((browsers) => {
  document.getElementById('import-none').hidden = browsers.length > 0;
  for (const { id, name } of browsers) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'btn-secondary', textContent: name });
    button.dataset.browser = id;
    button.addEventListener('click', async () => {
      button.disabled = true;
      const result = await window.guppyInternal.browsers.import(id).catch(() => ({ status: 'error' }));
      const message = { ok: 'import.ok', partial: 'import.partial' }[result.status] ?? 'import.error';
      importResult.textContent = t(message, { ...result, name });
      button.disabled = false;
    });
    importButtons.append(button);
  }
}).catch(() => {});
