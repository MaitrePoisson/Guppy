// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
(() => {
  const root = document.documentElement;
  const callbacks = [];
  let msgs = {};
  const t = (key, params) => String(Object.hasOwn(msgs, key) ? msgs[key] : key).replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m));
  const known = (key) => Object.hasOwn(msgs, key);

  function apply({ lang, messages }) {
    msgs = messages;
    root.lang = lang;
    for (const el of document.querySelectorAll('[data-i18n]')) if (known(el.dataset.i18n)) el.textContent = t(el.dataset.i18n);
    for (const attr of ['title', 'aria-label', 'placeholder']) {
      for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) {
        const key = el.getAttribute(`data-i18n-${attr}`);
        if (known(key)) el.setAttribute(attr, t(key));
      }
    }
  }

  window.t = t;
  window.i18nPreview = apply;
  window.onLanguage = (cb) => { callbacks.push(cb); };
  window.i18nReady = window.guppyInternal.i18n.get().then(apply, () => {}).finally(() => root.classList.remove('i18n-pending'));
  window.guppyInternal.i18n.onChange((data) => { apply(data); for (const cb of callbacks) cb(data.lang); });
})();
