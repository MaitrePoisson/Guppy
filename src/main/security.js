'use strict';
// Sécurité de base : filtrage des navigations initiées par les pages, liens externes, permissions web.
const { shell } = require('electron');

const EXTERNAL = new Set(['mailto:', 'tel:']); // seuls schémas confiés à l'OS (liste blanche)

// Navigation demandée par une page (clic, window.open, script) : 'allow' | 'external' | 'block'.
// http(s) toujours ; guppy:// seulement depuis une page guppy:// ; file:, data:, javascript: et le reste jamais.
// Les saisies de l'utilisateur (omnibox → loadURL) ne passent pas par ici : file: y reste permis.
function pageNavigation(url, fromUrl = '') {
  let p;
  try { p = new URL(url).protocol; } catch { return 'block'; }
  if (p === 'http:' || p === 'https:') return 'allow';
  if (p === 'guppy:') return /^guppy:/.test(fromUrl) ? 'allow' : 'block';
  return EXTERNAL.has(p) ? 'external' : 'block';
}

const openExternal = (url) => { shell.openExternal(url).catch(() => {}); };

// Garde d'un onglet : liens, window.open, redirections. `openTab(url)` ouvre un onglet interne.
function guardTab(wc, { openTab }) {
  wc.setWindowOpenHandler(({ url }) => {
    const verdict = pageNavigation(url, wc.getURL());
    if (verdict === 'external') openExternal(url);
    else if (verdict === 'allow') openTab(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    const verdict = pageNavigation(url, wc.getURL());
    if (verdict === 'allow') return;
    e.preventDefault();
    if (verdict === 'external') openExternal(url);
  });
  // Une redirection serveur ne mène jamais qu'à du http(s) : jamais vers file:, guppy:, data:…
  wc.on('will-redirect', (e, url) => { if (!/^https?:/i.test(url)) e.preventDefault(); });
}

// Fenêtre de l'interface : ne navigue jamais, n'ouvre rien.
function lockUi(wc) {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Toutes les permissions web (caméra, micro, géolocalisation, notifications…) sont refusées.
function denyPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  ses.setPermissionCheckHandler(() => false);
}

module.exports = { pageNavigation, guardTab, lockUi, denyPermissions };
