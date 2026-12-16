// Shared by the translated guppy:// pages (loaded after the markup, before the page script; the <html> carries class="i18n-pending").
// Translates data-i18n (text), data-i18n-title / -aria-label / -placeholder, sets <html lang>; live on every language change.
// Page scripts wait for window.i18nReady and register window.onLanguage(cb) for what they render themselves.
(() => {
  const root = document.documentElement;
  const callbacks = [];
  let msgs = {};
  const t = (key, params) => String(Object.hasOwn(msgs, key) ? msgs[key] : key).replace(/\{(\w+)\}/g, (m, k) => (params && k in params ? String(params[k]) : m));
  // A missing key keeps the English text written in the markup.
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
  window.i18nPreview = apply; // shows another language's messages in this page only (nothing stored, no event)
  window.onLanguage = (cb) => { callbacks.push(cb); };
  // Failure of the service: the English markup stays, the page is shown anyway.
  window.i18nReady = window.guppyInternal.i18n.get().then(apply, () => {}).finally(() => root.classList.remove('i18n-pending'));
  window.guppyInternal.i18n.onChange((data) => { apply(data); for (const cb of callbacks) cb(data.lang); });
})();
