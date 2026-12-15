'use strict';
// Omnibox input resolution: pure function, no Electron access.

const SEARCH = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  google: 'https://www.google.com/search?q=',
};
const OPEN_SCHEMES = new Set(['http', 'https', 'file', 'guppy']);
const HOST_PORT = /^(?:\[[0-9a-f:.]+\]|localhost|(?:\d{1,3}\.){3}\d{1,3}|(?:[\p{L}0-9](?:[\p{L}0-9-]*[\p{L}0-9])?\.)+\p{L}{2,})(?::\d{1,5})?$/iu;
const LOCAL_HOST = /^(?:\[|localhost|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/i;

function searchUrl(text, engine) {
  return (SEARCH[engine] || SEARCH.duckduckgo) + encodeURIComponent(text);
}

// Returns the URL to load, or null if the input is empty.
function resolveInput(input, engine) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  if (/\s/.test(text)) return searchUrl(text, engine);

  // "localhost:3000" looks like a scheme: the port (digits) tells them apart.
  const scheme = /^([a-z][a-z0-9+.-]*):(?!\d+(?:[/?#]|$))/i.exec(text);
  if (scheme) {
    // javascript:, data:, mailto:... are never executed: treated as a search.
    return OPEN_SCHEMES.has(scheme[1].toLowerCase()) && URL.canParse(text) ? text : searchUrl(text, engine);
  }

  const host = text.split(/[/?#]/, 1)[0];
  if (HOST_PORT.test(host)) return (LOCAL_HOST.test(host) ? 'http://' : 'https://') + text;
  return searchUrl(text, engine);
}

module.exports = { resolveInput, searchUrl };
