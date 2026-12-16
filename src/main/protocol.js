// guppy:// scheme: internal pages served from src/internal, with a dedicated preload reserved for these pages.
const { protocol, session } = require('electron');
const fs = require('fs');
const path = require('path');

const INTERNAL_DIR = path.join(__dirname, '..', 'internal');
const PAGES = ['home', 'history', 'bookmarks', 'downloads', 'settings', 'error', 'welcome'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const ASSET = /^[\w-]+\.(js|css|svg|png)$/; // flat name: no "/" or ".." possible

// Must be called BEFORE app.ready.
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'guppy', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

// Resolves a guppy:// URL to a file path in src/internal, or null.
function resolveInternal(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== 'guppy:' || !PAGES.includes(u.hostname)) return null;
  const name = u.pathname === '/' ? u.hostname + '.html' : u.pathname.slice(1);
  if (!name.endsWith('.html') && !ASSET.test(name)) return null;
  return path.join(INTERNAL_DIR, name);
}

// Tab session: serves guppy:// and attaches the internal preload only to pages of that scheme (re-checked in the preload).
function createTabSession() {
  const ses = session.fromPartition('persist:guppy-tabs');
  ses.protocol.handle('guppy', async (req) => {
    const file = resolveInternal(req.url);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      return new Response(await fs.promises.readFile(file), { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
    } catch { return new Response('Not found', { status: 404 }); }
  });
  ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|guppy)\/\S+/gi, '')); // without "Electron" tokens: some sites refuse the connection
  ses.registerPreloadScript({ type: 'frame', filePath: path.join(INTERNAL_DIR, 'internal-preload.js') });
  return ses;
}

const isInternalSender = (e) => e.senderFrame === e.sender.mainFrame && /^guppy:\/\//.test(e.senderFrame.url);

module.exports = { registerSchemes, createTabSession, resolveInternal, isInternalSender, PAGES };
