// Load error page: guppy://error?u=<address>&d=<Chromium code>. Everything goes through textContent.
const q = new URLSearchParams(location.search);
const url = q.get('u') || '';
const WHY = {
  ERR_NAME_NOT_RESOLVED: "The domain name does not exist or the DNS server is unreachable.",
  ERR_INTERNET_DISCONNECTED: 'You appear to be offline.',
  ERR_CONNECTION_REFUSED: 'The server refused the connection.',
  ERR_CONNECTION_TIMED_OUT: 'The server took too long to respond.',
};
const desc = (q.get('d') || '').replace(/^net::/, '');
document.getElementById('url').textContent = url;
document.getElementById('reason').textContent = (desc.startsWith('ERR_CERT') ? 'The site\'s security certificate is invalid.' : WHY[desc] || 'The page failed to load.') + (desc ? ` (${desc})` : '');
// Only http(s) addresses are retried here (for file:, use F5: navigating to file: from guppy:// is blocked).
const retry = document.getElementById('retry');
retry.hidden = !/^https?:\/\//i.test(url);
retry.addEventListener('click', () => { location.href = url; });
