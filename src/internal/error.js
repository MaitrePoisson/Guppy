// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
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
const renderReason = () => {
  const key = crashed ? 'error.why.crashed' : desc.startsWith('ERR_CERT') ? 'error.why.cert' : WHY[desc] || 'error.why.generic';
  document.getElementById('reason').textContent = t(key) + (desc && !crashed ? ` (${desc})` : '');
};
window.i18nReady.then(renderReason);
window.onLanguage(renderReason);
const retry = document.getElementById('retry');
retry.hidden = !/^https?:\/\//i.test(url);
retry.addEventListener('click', () => { location.href = url; });
