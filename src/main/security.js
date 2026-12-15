'use strict';
// Basic security: filtering of page-initiated navigations, external links, web permissions.
const { shell } = require('electron');

const EXTERNAL = new Set(['mailto:', 'tel:']); // only schemes handed to the OS (allowlist)

// Navigation requested by a page (click, window.open, script) : 'allow' | 'external' | 'block'.
// http(s) always; guppy:// only from a guppy:// page; file:, data:, javascript: and the rest never.
// User input (omnibox -> loadURL) does not go through here: file: remains allowed there.
function pageNavigation(url, fromUrl = '') {
  let p;
  try { p = new URL(url).protocol; } catch { return 'block'; }
  if (p === 'http:' || p === 'https:') return 'allow';
  if (p === 'guppy:') return /^guppy:/.test(fromUrl) ? 'allow' : 'block';
  return EXTERNAL.has(p) ? 'external' : 'block';
}

const openExternal = (url) => { shell.openExternal(url).catch(() => {}); };

// Tab guard: links, window.open, redirects. `openTab(url)` opens an internal tab.
function guardTab(wc, { openTab }) {
  let opened = [];
  wc.setWindowOpenHandler(({ url }) => {
    const verdict = pageNavigation(url, wc.getURL());
    if (verdict === 'external') openExternal(url);
    else if (verdict === 'allow') {
      // Flood guard: at most 5 tabs opened by a page within 5 s.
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
  // No guppy:// page in a subframe (clickjacking of the settings by a web page).
  wc.on('will-frame-navigate', (e) => { if (!e.isMainFrame && /^guppy:/i.test(e.url)) e.preventDefault(); });
  // A server redirect only ever leads to http(s): never to file:, guppy:, data:...
  wc.on('will-redirect', (e, url) => { if (!/^https?:/i.test(url)) e.preventDefault(); });
}

// UI window: never navigates, opens nothing.
function lockUi(wc) {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Web permissions denied (camera, microphone, geolocation, notifications...), except fullscreen and clipboard copy (user gesture required).
const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write']);
function denyPermissions(ses) {
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED.has(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));
}

module.exports = { pageNavigation, guardTab, lockUi, denyPermissions };
