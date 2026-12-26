// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
(() => {
  const doc = document;
  const body = doc.body;
  if (!body || !/^https?:$/.test(location.protocol)) return null;
  const CAP = 1500000;
  const split = (s) => new Set(s.split(' '));
  const DROP = split('script style noscript template iframe object embed input button select textarea dialog svg math canvas audio video map head title link meta base option');
  const BLOCK = split('address article aside blockquote body center details dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main nav ol p pre section table tbody thead tfoot tr td th caption ul');
  const CONTEXT_TAGS = split('header footer aside nav');
  const CONTEXT_ROLES = split('banner navigation complementary contentinfo');
  const DROP_ROLES = split('dialog alertdialog alert');
  const NOISE = split('ad ads advert adverts advertisement banner cookie cookies consent gdpr popup modal newsletter subscribe subscription share sharing social sidebar promo sponsor sponsored related comment comments breadcrumb breadcrumbs paywall');
  const KEEP_BLOCK = split('p h1 h2 h3 h4 h5 h6 ul ol li blockquote pre table thead tbody tfoot tr td th caption dl dt dd figure figcaption hr');
  const KEEP_INLINE = split('em strong b i u s sub sup code mark abbr time');
  const LOOSE = split('blockquote figure dd');
  const KEPT_ATTRIBUTES = { ol: ['start'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'], time: ['datetime'], abbr: ['title'] };
  const PARTS = split('tr thead tbody tfoot td th caption li dt dd');
  const SEMANTIC = 'article, [role="main"], main, [itemprop="articleBody"]';
  const SHARE = /(facebook\.com\/(sharer|share)|twitter\.com\/(intent|share)|x\.com\/(intent|share)|linkedin\.com\/(share|sharing)|pinterest\.[a-z.]+\/pin\/create|api\.whatsapp\.com\/send|wa\.me\/\?|t\.me\/share|reddit\.com\/submit|mailto:\?)/i;
  const squash = (s) => s.replace(/\s+/g, ' ').trim();

  const noisy = (el) => {
    const raw = `${el.getAttribute('id') || ''} ${el.getAttribute('class') || ''} ${el.getAttribute('aria-label') || ''}`;
    return raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).some((word) => NOISE.has(word));
  };
  const chosen = (el) => !!range && el.contains(range.commonAncestorContainer);
  const cache = new Map();
  const compute = (el) => {
    if (DROP.has(el.localName)) return true;
    if (el === body) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    if (DROP_ROLES.has(el.getAttribute('role'))) return true;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (style.position === 'fixed' && !chosen(el)) return true;
    if (!noisy(el) || chosen(el)) return false;
    return !(el.matches(SEMANTIC) || [...el.querySelectorAll(SEMANTIC)].some((inner) => !noisy(inner)));
  };
  const base = (el) => {
    let value = cache.get(el);
    if (value === undefined) { value = compute(el); cache.set(el, value); }
    return value;
  };
  const context = (el) => CONTEXT_TAGS.has(el.localName) || CONTEXT_ROLES.has(el.getAttribute('role'));
  const skip = (el, keep) => base(el) || (!keep && context(el));

  const memo = new Map();
  const measure = (el) => {
    let m = memo.get(el);
    if (m) return m;
    m = { text: 0, link: 0, p80: 0, p40: 0, kids: [] };
    memo.set(el, m);
    let buffer = '';
    let link = 0;
    const flush = () => {
      const length = squash(buffer).length;
      if (length) {
        m.text += length;
        m.link += Math.min(link, length);
        if (link * 2 < length) {
          if (length >= 80) m.p80++;
          if (length >= 40) m.p40++;
        }
      }
      buffer = '';
      link = 0;
    };
    const inline = (node, inLink) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) {
          buffer += child.nodeValue;
          if (inLink) link += child.nodeValue.length;
        } else if (child.nodeType === 1 && !skip(child, false)) {
          const name = child.localName;
          if (name === 'br') flush();
          else if (BLOCK.has(name)) {
            flush();
            const inner = measure(child);
            m.kids.push(child);
            m.text += inner.text;
            m.link += inner.link;
            m.p80 += inner.p80;
            m.p40 += inner.p40;
          } else inline(child, inLink || name === 'a');
        }
      }
    };
    inline(el, false);
    flush();
    return m;
  };
  const score = (m) => m.text - 2 * m.link + 25 * m.p80;
  const enough = (m) => m.text >= 280 && m.p40 >= 2;

  const selecting = globalThis.__harpon === 'selection';
  const clipping = globalThis.__harpon === 'page';
  const range = (() => {
    if (!selecting) return null;
    const active = doc.activeElement;
    const selection = getSelection();
    if (!selection || !selection.rangeCount || (active && /^(input|textarea)$/.test(active.localName))) return null;
    const found = selection.getRangeAt(0);
    return found.collapsed || !found.toString().trim() ? null : found;
  })();
  if (selecting && !range) return null;
  const scope = () => {
    let el = range.commonAncestorContainer;
    if (el.nodeType !== 1) el = el.parentElement;
    while (el && el !== body && (!BLOCK.has(el.localName) || PARTS.has(el.localName))) el = el.parentElement;
    if (el && el !== body && KEEP_BLOCK.has(el.localName) && el.parentElement) el = el.parentElement;
    return el && body.contains(el) ? el : body;
  };

  const live = [];
  const collect = (el) => {
    if (BLOCK.has(el.localName)) live.push(el);
    for (const child of el.children) if (!skip(child, false)) collect(child);
  };
  collect(body);

  let candidate = range ? scope() : null;
  let semantic = false;
  for (const selector of range ? [] : ['article', '[role="main"]', 'main', '[itemprop="articleBody"]']) {
    let best = null;
    for (const el of live) if (el.matches(selector) && (!best || measure(el).text > measure(best).text)) best = el;
    if (best && enough(measure(best))) { candidate = best; semantic = true; break; }
  }
  if (!candidate) {
    let best = null;
    for (const el of live) if (!best || score(measure(el)) > score(measure(best))) best = el;
    for (;;) {
      const m = measure(best);
      let top = null;
      for (const kid of m.kids) if (!top || score(measure(kid)) > score(measure(top))) top = kid;
      if (top && score(measure(top)) >= 0.75 * score(m)) best = top;
      else break;
    }
    if (!enough(measure(best))) {
      if (!(clipping && measure(best).text > 0)) return null;
      while (best !== body && PARTS.has(best.localName) && best.parentElement) best = best.parentElement;
      if (best !== body && KEEP_BLOCK.has(best.localName) && best.parentElement) best = best.parentElement;
    }
    candidate = best;
  }

  const meta = (selector) => { const el = doc.querySelector(selector); return el ? squash(el.getAttribute('content') || '') : ''; };
  const hiddenIn = (el) => { for (let e = el; e && e !== candidate; e = e.parentElement) if (base(e)) return true; return false; };
  const pageTitle = squash(doc.title).toLowerCase();
  const titleElement = [...candidate.querySelectorAll('h1')].find((h) => squash(h.textContent) && !hiddenIn(h))
    || [...doc.querySelectorAll('h1')].find((h) => { const text = squash(h.textContent).toLowerCase(); return text && pageTitle.includes(text) && !hiddenIn(h); });
  const longest = (parts) => parts.reduce((a, b) => (b.length > a.length ? b : a), '');
  const title = (titleElement ? squash(titleElement.textContent) : meta('meta[property="og:title"]') || squash(longest(doc.title.split(/\s+[|\-\u2013\u2014\u00b7\u00bb]\s+/))) || location.hostname).slice(0, 300);
  const authorElement = candidate.querySelector('[rel~="author"], [itemprop="author"]') || doc.querySelector('[rel~="author"], [itemprop="author"]');
  const byline = (meta('meta[name="author"]') || (authorElement ? squash(authorElement.textContent) : '')).slice(0, 200);
  const timeElement = candidate.querySelector('time[datetime]') || doc.querySelector('time[datetime]');
  const date = (meta('meta[property="article:published_time"]') || meta('meta[itemprop="datePublished"]') || (timeElement ? timeElement.getAttribute('datetime') : '') || '').trim().slice(0, 64);
  const site = meta('meta[property="og:site_name"]').slice(0, 120);
  const langElement = candidate.closest('[lang]');
  const dirElement = candidate.closest('[dir]');
  const dir = ((dirElement ? dirElement.getAttribute('dir') : doc.documentElement.dir) || '').trim().toLowerCase() === 'rtl' ? 'rtl' : '';
  const lang = ((langElement ? langElement.getAttribute('lang') : doc.documentElement.lang) || '').trim().slice(0, 35);

  const safeHref = (raw) => {
    const value = raw.trim();
    if (!value || value[0] === '#') return '';
    try {
      const url = new URL(value, doc.baseURI);
      if (!/^(https?|mailto):$/.test(url.protocol)) return '';
      if (url.hash && url.href.split('#')[0] === location.href.split('#')[0]) return '';
      return url.href;
    } catch { return ''; }
  };
  const firstOf = (list) => (list || '').split(',')[0].trim().split(/\s+/)[0];
  const imageSource = (img, picture) => {
    const source = picture && picture.querySelector('source[srcset]');
    const options = [img.getAttribute('data-src'), img.getAttribute('data-lazy-src'), img.getAttribute('data-original'), firstOf(img.getAttribute('data-srcset')), img.getAttribute('src'), firstOf(img.getAttribute('srcset')), source ? firstOf(source.getAttribute('srcset')) : ''];
    let found = '';
    for (const option of options) {
      const value = (option || '').trim();
      if (!value) continue;
      if (/^data:/i.test(value)) {
        if (/^data:image\/(png|jpe?g|gif|webp)[;,]/i.test(value) && value.length <= 20000) { found = value; break; }
        continue;
      }
      try {
        const url = new URL(value, doc.baseURI);
        if (/^https?:$/.test(url.protocol)) { found = url.href; break; }
      } catch {}
    }
    if (!found) return '';
    const width = parseInt(img.getAttribute('width'), 10);
    const height = parseInt(img.getAttribute('height'), 10);
    if (width < 50 || height < 50) return '';
    if (img.complete && img.currentSrc === found && img.naturalWidth && (img.naturalWidth < 50 || img.naturalHeight < 50)) return '';
    return found;
  };

  const out = doc.createElement('div');
  let size = 0;
  let full = false;
  const put = (state, parent, node) => {
    if (state.loose) {
      if (!state.p) { state.p = doc.createElement('p'); parent.appendChild(state.p); }
      state.p.appendChild(node);
    } else parent.appendChild(node);
  };
  const slice = (node) => {
    const value = node.nodeValue;
    if (!range) return value;
    return value.slice(node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : value.length);
  };
  const walk = (source, parent, state) => {
    for (const child of source.childNodes) {
      if (full) return;
      if (range && !range.intersectsNode(child)) continue;
      if (child.nodeType === 3) {
        const value = slice(child);
        if (range && !value) continue;
        if (state.loose && !state.p && !value.trim()) continue;
        size += value.length;
        if (size > CAP) { full = true; return; }
        put(state, parent, doc.createTextNode(value));
        continue;
      }
      if (child.nodeType !== 1 || skip(child, semantic)) continue;
      const name = child.localName;
      if (name === 'form') continue;
      if (name === 'br') {
        if (state.loose) state.p = null;
        else parent.appendChild(doc.createElement('br'));
      } else if (name === 'a') {
        const raw = child.getAttribute('href') || '';
        if (SHARE.test(raw)) continue;
        const href = safeHref(raw);
        if (!href) { walk(child, parent, state); continue; }
        const link = doc.createElement('a');
        link.setAttribute('href', href);
        size += href.length + 20;
        put(state, parent, link);
        walk(child, link, { loose: false, p: null });
      } else if (name === 'img' || name === 'picture') {
        const img = name === 'picture' ? child.querySelector('img') : child;
        const src = img && !base(img) ? imageSource(img, name === 'picture' ? child : null) : '';
        if (!src) continue;
        const image = doc.createElement('img');
        image.setAttribute('src', src);
        const alt = img.getAttribute('alt');
        if (alt) image.setAttribute('alt', alt.slice(0, 300));
        size += src.length + (alt ? alt.length : 0) + 30;
        put(state, parent, image);
      } else if (KEEP_BLOCK.has(name)) {
        if (child === titleElement && !range) continue;
        if (size > CAP) { full = true; return; }
        state.p = null;
        const element = doc.createElement(name);
        for (const attribute of KEPT_ATTRIBUTES[name] || []) {
          const value = child.getAttribute(attribute);
          if (value) element.setAttribute(attribute, value.slice(0, 200));
        }
        size += 20;
        parent.appendChild(element);
        if (name !== 'hr') walk(child, element, { loose: LOOSE.has(name), p: null });
      } else if (KEEP_INLINE.has(name)) {
        const element = doc.createElement(name);
        for (const attribute of KEPT_ATTRIBUTES[name] || []) {
          const value = child.getAttribute(attribute);
          if (value) element.setAttribute(attribute, value.slice(0, 200));
        }
        size += 20;
        put(state, parent, element);
        walk(child, element, { loose: false, p: null });
      } else if (BLOCK.has(name)) {
        state.p = null;
        walk(child, parent, state);
        state.p = null;
      } else walk(child, parent, state);
    }
  };
  walk(candidate, out, { loose: true, p: null });

  const EMPTYABLE = 'p, ul, ol, li, blockquote, figure, figcaption, a, em, strong, b, i, u, s, sub, sup, code, mark, abbr, time, table, dl, pre';
  for (const el of [...out.querySelectorAll(EMPTYABLE)].reverse()) {
    if (!el.textContent.trim() && !el.querySelector('img, hr')) el.remove();
  }
  let html = out.innerHTML;
  if (html.length > CAP) {
    let total = 0;
    for (const node of [...out.childNodes]) {
      total += node.nodeType === 1 ? node.outerHTML.length : node.nodeValue.length;
      if (total > CAP) node.remove();
    }
    html = out.innerHTML;
  }
  const text = squash(out.textContent).length;
  const images = [...new Set([...out.querySelectorAll('img')].map((img) => img.getAttribute('src')))].slice(0, 200);
  if (!text && !images.length) return null;
  return JSON.stringify({ title, byline, site, date, lang, dir, url: location.href, html, text, images });
})()
