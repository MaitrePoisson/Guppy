const { isBookmarkable } = require('./bookmarks');

// Netscape bookmark file (the format Chrome, Firefox and Edge export): a pure parser and serializer, no file access.
const MAX_BYTES = 5 * 1024 * 1024;
// Folders deeper than this are flattened into their parent so every imported item stays within the store's depth limit (5).
const MAX_FOLDER_DEPTH = 4;

class InvalidBookmarkFile extends Error {
  constructor(message = 'not a bookmarks file') { super(message); this.name = 'InvalidBookmarkFile'; }
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '\u00a9', reg: '\u00ae', hellip: '\u2026', ndash: '\u2013', mdash: '\u2014', laquo: '\u00ab', raquo: '\u00bb', eacute: '\u00e9', egrave: '\u00e8', agrave: '\u00e0', ccedil: '\u00e7' };
// One pass, so "&amp;lt;" stays "&lt;"; an unknown or out-of-range entity is left as written.
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/g, (m, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()] ?? m;
  const cp = dec ? parseInt(dec, 10) : parseInt(hex, 16);
  return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m;
});
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const attrs = (src) => {
  const out = {};
  for (const m of src.matchAll(/([a-zA-Z_][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4]);
  return out;
};
const seconds = (v) => { const n = parseInt(v, 10); return n > 0 && n < 4e10 ? n * 1000 : undefined; };

// Tolerant tokenizer: any case, optional <p>, </DL>, </A>, extra closers, named/numeric entities. Only http(s) links are kept.
// Returns {items, invalid}: items = [{type:'folder', title, children} | {type:'bookmark', title, url, addedAt?}], invalid = links dropped.
function parseNetscape(input) {
  let html = input;
  if (Buffer.isBuffer(input)) {
    if (input.length > MAX_BYTES || input.includes(0)) throw new InvalidBookmarkFile();
    html = input.toString('utf8');
  } else if (typeof input !== 'string' || Buffer.byteLength(input) > MAX_BYTES) throw new InvalidBookmarkFile();
  html = html.replace(/^\ufeff/, '');
  if (!/<!DOCTYPE\s+NETSCAPE-Bookmark-file-1/i.test(html) && !(/<dl[\s>]/i.test(html) && /<dt[\s>]/i.test(html))) throw new InvalidBookmarkFile();
  html = html.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '');

  const items = [];
  const stack = [{ list: items, depth: 0 }];
  let pending = null; // container the next <DL> opens (set by a folder heading)
  let open = null; // heading or link whose title text is being collected
  let invalid = 0;
  const finish = () => {
    if (!open) return;
    const text = decode(open.text).replace(/\s+/g, ' ').trim();
    const top = stack[stack.length - 1];
    if (open.kind === 'h3') {
      if (text && top.depth < MAX_FOLDER_DEPTH) {
        const folder = { type: 'folder', title: text, children: [] };
        const added = seconds(open.at['add_date']);
        if (added) folder.addedAt = added;
        top.list.push(folder);
        pending = { list: folder.children, depth: top.depth + 1 };
      } else pending = top;
    } else if (isBookmarkable(open.at.href?.trim()) && URL.canParse(open.at.href.trim())) {
      const url = open.at.href.trim();
      const b = { type: 'bookmark', title: text || url, url };
      const added = seconds(open.at['add_date']);
      if (added) b.addedAt = added;
      top.list.push(b);
    } else invalid++;
    open = null;
  };

  const token = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|<[!?][^>]*>|[^<]+|</g;
  for (const m of html.matchAll(token)) {
    if (!m[2]) { if (open && m[0][0] !== '<') open.text += m[0]; continue; }
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (open && ((closing && (tag === open.kind || tag === 'dl')) || (!closing && ['dt', 'dl', 'dd', 'h3', 'a'].includes(tag)))) finish();
    if (closing) { if (tag === 'dl' && stack.length > 1) stack.pop(); continue; }
    if (tag === 'dt' || tag === 'a') pending = null; // a folder with no <DL> of its own stays empty
    if (tag === 'dl') { stack.push(pending || stack[stack.length - 1]); pending = null; }
    else if (tag === 'h3' || tag === 'a') open = { kind: tag, at: attrs(m[3]), text: '' };
  }
  finish();
  return { items, invalid };
}

// tree = bookmarks.tree() (folders carry `children`). ADD_DATE is in seconds, as in Chrome and Firefox exports.
function toNetscape(tree) {
  const date = (n) => (Number.isFinite(n.addedAt) ? ` ADD_DATE="${Math.floor(n.addedAt / 1000)}"` : '');
  const render = (nodes, pad) => nodes.map((n) => (n.type === 'folder'
    ? `${pad}<DT><H3${date(n)}>${escapeHtml(n.title)}</H3>\n${pad}<DL><p>\n${render(n.children || [], pad + '    ')}${pad}</DL><p>\n`
    : `${pad}<DT><A HREF="${escapeHtml(n.url)}"${date(n)}>${escapeHtml(n.title)}</A>\n`)).join('');
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<!-- This is an automatically generated file. It will be read and overwritten. DO NOT EDIT! -->\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${render(tree, '    ')}</DL><p>\n`;
}

module.exports = { parseNetscape, toNetscape, InvalidBookmarkFile, MAX_BYTES };
