// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
'use strict';
const api = window.guppyClip;
const collapse = document.getElementById('collapse');
const show = (panel) => {
  document.querySelector('.panel').classList.toggle('collapsed', panel.collapsed);
  const label = window.t(panel.collapsed ? 'clip.expand' : 'clip.collapse');
  collapse.setAttribute('aria-expanded', String(!panel.collapsed));
  collapse.title = collapse.ariaLabel = label;
  document.getElementById('chevron').setAttribute('href', `../theme/icons.svg#i-${panel.collapsed ? 'down' : 'up'}`);
};
collapse.addEventListener('click', () => api.collapse(collapse.getAttribute('aria-expanded') === 'true').then(show));
document.getElementById('close').addEventListener('click', () => api.close());
window.i18nReady.then(async () => {
  show(await api.get());
  document.getElementById('empty').hidden = (await window.guppyInternal.clip.list()).length > 0;
});
