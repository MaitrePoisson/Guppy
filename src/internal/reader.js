// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const main = document.getElementById('reader');
const HTML_NS = 'http://www.w3.org/1999/xhtml';
const KEEP = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'sub', 'sup', 'br', 'hr', 'figure', 'figcaption', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'caption', 'dl', 'dt', 'dd', 'time', 'mark', 'abbr']);
const DROP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'select', 'textarea', 'link', 'meta', 'base', 'title', 'head', 'frame', 'frameset', 'applet', 'audio', 'video', 'canvas']);
const COPIED = { th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'], time: ['datetime'], abbr: ['title'], ol: ['start'] };
const COUNT = /^\d{1,4}$/;
const LANG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const address = (value, base, protocols) => {
  try {
    const url = new URL(value, base);
    return protocols.includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

const element = (source, base) => {
  const tag = source.localName;
  const el = document.createElement(tag);
  if (tag === 'a') {
    const href = address(source.getAttribute('href'), base, ['http:', 'https:', 'mailto:']);
    if (!href) return null;
    el.setAttribute('href', href);
    el.setAttribute('rel', 'noopener noreferrer');
  } else if (tag === 'img') {
    const src = address(source.getAttribute('src'), base, ['http:', 'https:']);
    if (!src) return false;
    el.setAttribute('src', src);
    el.setAttribute('alt', source.getAttribute('alt') || '');
    for (const name of ['width', 'height']) if (COUNT.test(source.getAttribute(name) || '')) el.setAttribute(name, source.getAttribute(name));
    el.setAttribute('referrerpolicy', 'no-referrer');
    el.setAttribute('loading', 'lazy');
  }
  for (const name of COPIED[tag] || []) if (source.hasAttribute(name)) el.setAttribute(name, source.getAttribute(name));
  return el;
};

const rebuild = (node, base) => {
  const out = document.createDocumentFragment();
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.append(child.data);
    } else if (child.nodeType === Node.ELEMENT_NODE && child.namespaceURI === HTML_NS && !DROP.has(child.localName)) {
      const inner = rebuild(child, base);
      const el = KEEP.has(child.localName) ? element(child, base) : null;
      if (el === false) continue;
      if (el) {
        el.append(inner);
        out.append(el);
      } else {
        out.append(inner);
      }
    }
  }
  return out;
};

const sanitize = (html, base) => rebuild(new DOMParser().parseFromString(html, 'text/html').body, base);

const add = (parent, tag, text, className) => {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  parent.append(el);
  return el;
};

const dated = (value) => {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? value : time.toLocaleDateString(document.documentElement.lang, { dateStyle: 'long' });
};

const renderArticle = (article) => {
  const el = document.createElement('article');
  el.className = 'reader-article';
  el.tabIndex = -1;
  if (LANG.test(article.lang)) el.lang = article.lang;
  if (article.dir === 'rtl') el.dir = 'rtl';
  add(el, 'h1', article.title);
  const info = [article.byline, article.site, article.date && dated(article.date)].filter(Boolean).join(' · ');
  if (info) add(el, 'p', info, 'reader-info');
  const body = document.createElement('div');
  body.className = 'reader-body';
  body.append(sanitize(article.html, article.url));
  el.append(body);
  main.append(el);
  return el;
};

const renderState = (key) => {
  const state = document.createElement('div');
  state.className = 'reader-state';
  add(state, 'p', t(key));
  const back = add(state, 'button', t('reader.back'), 'btn-primary');
  back.type = 'button';
  back.addEventListener('click', exit);
  main.append(state);
  back.focus();
};

let shown;
const render = (view, entering) => {
  shown = view;
  main.replaceChildren();
  document.querySelector('.reader-tools').hidden = view.status !== 'ok';
  if (view.status === 'ok') {
    document.title = view.article.title;
    const article = renderArticle(view.article);
    if (entering) article.focus({ preventScroll: true });
  } else {
    renderState(view.status === 'empty' ? 'reader.empty' : 'reader.missing');
  }
};

const root = document.documentElement;
const SIZES = { min: 14, max: 28, step: 2 };
const smaller = document.getElementById('smaller');
const larger = document.getElementById('larger');
const sizeLabel = document.getElementById('size');
const radios = [...document.querySelectorAll('#contrast [role=radio]')];
const announcement = document.getElementById('announce');
let prefs = { size: 18, contrast: 'normal' };
let saving = 0;

const showPrefs = () => {
  root.style.setProperty('--gp-reader-size', `${prefs.size}px`);
  root.dataset.readerContrast = prefs.contrast;
  sizeLabel.textContent = t('reader.size', { n: prefs.size });
  for (const [button, off] of [[smaller, prefs.size <= SIZES.min], [larger, prefs.size >= SIZES.max]]) {
    if (off && document.activeElement === button) (button === smaller ? larger : smaller).focus();
    button.disabled = off;
  }
  for (const radio of radios) {
    const on = radio.dataset.contrast === prefs.contrast;
    radio.setAttribute('aria-checked', String(on));
    radio.tabIndex = on ? 0 : -1;
  }
};

const fromSettings = (s) => {
  prefs = { size: s.readerFontSize, contrast: s.readerContrast };
  showPrefs();
};

const choose = (patch) => {
  prefs = { ...prefs, ...patch };
  showPrefs();
  announcement.textContent = t('reader.announce', { n: prefs.size, contrast: t(`reader.contrast.${prefs.contrast}`) });
  saving++;
  window.guppyInternal.settings.set({ readerFontSize: prefs.size, readerContrast: prefs.contrast }).catch(() => window.guppyInternal.settings.get()).then((s) => {
    if (!--saving && s) fromSettings(s);
  }, () => { saving--; });
};

smaller.addEventListener('click', () => choose({ size: Math.max(SIZES.min, prefs.size - SIZES.step) }));
larger.addEventListener('click', () => choose({ size: Math.min(SIZES.max, prefs.size + SIZES.step) }));
for (const radio of radios) radio.addEventListener('click', () => choose({ contrast: radio.dataset.contrast }));
document.getElementById('contrast').addEventListener('keydown', (event) => {
  const move = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!move) return;
  event.preventDefault();
  const next = radios[(radios.indexOf(document.activeElement) + move + radios.length) % radios.length];
  next.focus();
  next.click();
});

function exit() {
  window.guppyInternal.reader.exit().catch(() => {});
}

document.getElementById('exit').addEventListener('click', exit);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !event.defaultPrevented) exit();
});
window.onLanguage(() => { showPrefs(); if (shown) render(shown); });
window.guppyInternal.settings.onChange((s) => { if (!saving) fromSettings(s); });
const prefsLoaded = window.guppyInternal.settings.get().then(fromSettings, () => {});
window.i18nReady.then(() => prefsLoaded).then(() => window.guppyInternal.reader.get()).then((view) => render(view, true), () => render({ status: 'missing' }, true));
