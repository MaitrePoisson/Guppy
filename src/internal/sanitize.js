// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
(() => {
  const HTML_NS = 'http://www.w3.org/1999/xhtml';
  const KEEP = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'b', 'i', 'u', 's', 'sub', 'sup', 'br', 'hr', 'figure', 'figcaption', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'caption', 'dl', 'dt', 'dd', 'time', 'mark', 'abbr']);
  const DROP = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'select', 'textarea', 'link', 'meta', 'base', 'title', 'head', 'frame', 'frameset', 'applet', 'audio', 'video', 'canvas']);
  const COPIED = { th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'], time: ['datetime'], abbr: ['title'], ol: ['start'] };
  const COUNT = /^\d{1,4}$/;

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
  window.guppySanitize = sanitize;
})();
