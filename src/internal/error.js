// Load error page: guppy://error?u=<address>&d=<Chromium code>. Everything goes through textContent.
const q = new URLSearchParams(location.search);
const url = q.get('u') || '';
const WHY = {
  ERR_NAME_NOT_RESOLVED: 'error.why.dns',
  ERR_INTERNET_DISCONNECTED: 'error.why.offline',
  ERR_CONNECTION_REFUSED: 'error.why.refused',
  ERR_CONNECTION_TIMED_OUT: 'error.why.timeout',
};
const desc = (q.get('d') || '').replace(/^net::/, '');
const crashed = desc === 'crashed';
document.getElementById('url').textContent = url;
// The reason is rendered by the page (not data-i18n): translated again on every language change.
const renderReason = () => {
  const key = crashed ? 'error.why.crashed' : desc.startsWith('ERR_CERT') ? 'error.why.cert' : WHY[desc] || 'error.why.generic';
  document.getElementById('reason').textContent = t(key) + (desc && !crashed ? ` (${desc})` : '');
};
window.i18nReady.then(renderReason);
window.onLanguage(renderReason);
// Only http(s) addresses are retried here (for file:, use F5: navigating to file: from guppy:// is blocked).
const retry = document.getElementById('retry');
retry.hidden = !/^https?:\/\//i.test(url);
retry.addEventListener('click', () => { location.href = url; });
