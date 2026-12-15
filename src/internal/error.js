// Page d'erreur de chargement : guppy://error?u=<adresse>&d=<code Chromium>. Tout passe par textContent.
const q = new URLSearchParams(location.search);
const url = q.get('u') || '';
const WHY = {
  ERR_NAME_NOT_RESOLVED: "Le nom de domaine n'existe pas ou le serveur DNS est injoignable.",
  ERR_INTERNET_DISCONNECTED: 'Vous semblez hors connexion.',
  ERR_CONNECTION_REFUSED: 'Le serveur a refusé la connexion.',
  ERR_CONNECTION_TIMED_OUT: 'Le serveur met trop de temps à répondre.',
};
const desc = (q.get('d') || '').replace(/^net::/, '');
document.getElementById('url').textContent = url;
document.getElementById('reason').textContent = (desc.startsWith('ERR_CERT') ? 'Le certificat de sécurité du site est invalide.' : WHY[desc] || 'Le chargement a échoué.') + (desc ? ` (${desc})` : '');
// Seules les adresses http(s) sont rejouées ici (file: : F5, la navigation file: depuis guppy:// est bloquée).
const retry = document.getElementById('retry');
retry.hidden = !/^https?:\/\//i.test(url);
retry.addEventListener('click', () => { location.href = url; });
