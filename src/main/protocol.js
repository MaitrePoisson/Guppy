// Schéma guppy:// : pages internes servies depuis src/internal, preload dédié réservé à ces pages.
const { protocol, session } = require('electron');
const fs = require('fs');
const path = require('path');

const INTERNAL_DIR = path.join(__dirname, '..', 'internal');
const PAGES = ['home', 'history', 'bookmarks', 'settings', 'error'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const ASSET = /^[\w-]+\.(js|css|svg|png)$/; // nom plat : aucun « / » ni « .. » possible

// À appeler AVANT app.ready.
function registerSchemes() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'guppy', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
}

// Résout une URL guppy:// en chemin de fichier de src/internal, ou null.
function resolveInternal(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return null; }
  if (u.protocol !== 'guppy:' || !PAGES.includes(u.hostname)) return null;
  const name = u.pathname === '/' ? u.hostname + '.html' : u.pathname.slice(1);
  if (!name.endsWith('.html') && !ASSET.test(name)) return null;
  return path.join(INTERNAL_DIR, name);
}

// Session des onglets : sert guppy:// et n'attache le preload interne qu'aux pages de ce schéma (re-vérifié dans le preload).
function createTabSession() {
  const ses = session.fromPartition('persist:guppy-tabs');
  ses.protocol.handle('guppy', async (req) => {
    const file = resolveInternal(req.url);
    if (!file) return new Response('Introuvable', { status: 404 });
    try {
      return new Response(await fs.promises.readFile(file), { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
    } catch { return new Response('Introuvable', { status: 404 }); }
  });
  ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|guppy)\/\S+/gi, '')); // sans jetons « Electron » : certains sites refusent la connexion
  ses.registerPreloadScript({ type: 'frame', filePath: path.join(INTERNAL_DIR, 'internal-preload.js') });
  return ses;
}

const isInternalSender = (e) => e.senderFrame === e.sender.mainFrame && /^guppy:\/\//.test(e.senderFrame.url);

module.exports = { registerSchemes, createTabSession, resolveInternal, isInternalSender, PAGES };
