// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
const api = window.guppyDevtools;
const $ = (id) => document.getElementById(id);
const VIEWS = ['network', 'console', 'budget'];
const REFUSED = {
  internal: 'devtools.refused.internal',
  sleeping: 'devtools.refused.sleeping',
  crashed: 'devtools.refused.crashed',
};
const DOCK_LABEL = { bottom: 'devtools.dock.right', right: 'devtools.dock.bottom' };
const tabs = VIEWS.map((name) => $(`tab-${name}`));
const model = { view: 'network', dock: 'bottom', refused: null, network: new Map(), console: [], budget: null };

const setCount = (name, n) => {
  const count = $(`tab-${name}`).querySelector('.count');
  count.hidden = n === 0;
  count.textContent = String(n);
};

const render = () => {
  document.querySelector('.panel').classList.toggle('refused', Boolean(model.refused));
  $('notice').hidden = !model.refused;
  $('notice').textContent = model.refused ? window.t(REFUSED[model.refused] || REFUSED.internal) : '';
  for (const tab of tabs) {
    const on = tab.dataset.view === model.view;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`panel-${tab.dataset.view}`).hidden = !on;
  }
  const empty = { network: model.network.size === 0, console: model.console.length === 0, budget: !model.budget || model.budget.requests === 0 };
  for (const name of VIEWS) $(`panel-${name}`).querySelector('.empty').hidden = !empty[name];
  setCount('network', model.network.size);
  setCount('console', model.console.length);
  const label = window.t(DOCK_LABEL[model.dock]);
  $('dock').setAttribute('aria-pressed', String(model.dock === 'right'));
  $('dock').title = $('dock').ariaLabel = label;
};

const load = (shot) => {
  model.view = VIEWS.includes(shot.view) ? shot.view : 'network';
  model.dock = shot.dock;
  model.refused = shot.refused;
  model.network = new Map((shot.network || []).map((e) => [e.id, e]));
  model.console = shot.console || [];
  model.budget = shot.budget || null;
  render();
};

const reload = () => api.snapshot().then(load, () => {});

const choose = (name, focus) => {
  if (model.view === name) return;
  model.view = name;
  render();
  if (focus) $(`tab-${name}`).focus();
  api.view(name).catch(() => {});
};

for (const tab of tabs) tab.addEventListener('click', () => choose(tab.dataset.view));
$('tabs').addEventListener('keydown', (e) => {
  const at = VIEWS.indexOf(model.view);
  const next = { ArrowRight: (at + 1) % VIEWS.length, ArrowLeft: (at + VIEWS.length - 1) % VIEWS.length, Home: 0, End: VIEWS.length - 1 }[e.key];
  if (next === undefined || e.altKey || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  choose(VIEWS[next], true);
});

$('dock').addEventListener('click', () => api.setDock(model.dock === 'right' ? 'bottom' : 'right').then((now) => { model.dock = now.dock; render(); }, () => {}));
$('full').addEventListener('click', () => api.openNative().catch(() => {}));
$('close').addEventListener('click', () => api.close().catch(() => {}));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  e.preventDefault();
  api.close().catch(() => {});
});

api.onNetwork((delta) => {
  for (const entry of delta.entries || []) model.network.set(entry.id, entry);
  render();
});
api.onConsole((delta) => {
  const last = model.console.at(-1)?.id ?? 0;
  model.console.push(...(delta.entries || []).filter((e) => e.id > last));
  render();
});
api.onBudget((budget) => {
  model.budget = budget;
  render();
});
api.onState(reload);

window.onLanguage(render);
window.i18nReady.then(() => reload());
