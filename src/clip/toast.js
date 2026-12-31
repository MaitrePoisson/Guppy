// Copyright (c) 2026 Maitre Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const KINDS = ['copied', 'pinned', 'cut', 'empty', 'failed', 'novideo'];
const show = () => {
  const kind = location.hash.slice(1);
  document.getElementById('toast').textContent = KINDS.includes(kind) ? window.t(`clip.toast.${kind}`) : '';
};
window.i18nReady.then(show);
window.addEventListener('hashchange', () => window.i18nReady.then(show));
