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
  let opened = [];
  wc.setWindowOpenHandler(({ url }) => {
    const verdict = pageNavigation(url, wc.getURL());
    if (verdict === 'external') openExternal(url);
    else if (verdict === 'allow') {
      // Anti-bombardement : au plus 5 onglets ouverts par une page en 5 s.
      const now = Date.now();
      opened = opened.filter((t) => now - t < 5000);
      if (opened.length < 5) { opened.push(now); openTab(url); }
    }
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    const verdict = pageNavigation(url, wc.getURL());
    if (verdict === 'allow') return;
    e.preventDefault();
    if (verdict === 'external') openExternal(url);
  });
  // Aucune page guppy:// dans un sous-cadre (clic-jacking des réglages par une page web).
  wc.on('will-frame-navigate', (e) => { if (!e.isMainFrame && /^guppy:/i.test(e.url)) e.preventDefault(); });
  // Une redirection serveur ne mène jamais qu'à du http(s) : jamais vers file:, guppy:, data:…
  wc.on('will-redirect', (e, url) => { if (!/^https?:/i.test(url)) e.preventDefault(); });
}

// Fenêtre de l'interface : ne navigue jamais, n'ouvre rien.
function lockUi(wc) {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Permissions web refusées (caméra, micro, géolocalisation, notifications…), sauf plein écran et copie dans le presse-papiers (geste utilisateur requis).
const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write']);
function denyPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));
}

module.exports = { pageNavigation, guardTab, lockUi, denyPermissions };
