// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const $ = (id) => document.getElementById(id);
const auth = window.guppyAuth;

Promise.all([auth.info(), window.i18nReady]).then(([info]) => {
  $('prompt').textContent = t(info.proxy ? 'auth.promptProxy' : 'auth.prompt', { site: info.site });
  $('realm').textContent = info.realm ? t('auth.realm', { realm: info.realm }) : '';
  $('realm').hidden = !info.realm;
  document.title = t('auth.title');
  $('user').focus();
});

$('form').addEventListener('submit', (e) => { e.preventDefault(); auth.answer({ user: $('user').value, pass: $('pass').value, remember: $('remember').checked }); });
$('cancel').addEventListener('click', () => auth.answer(null));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); auth.answer(null); } });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const items = [...document.querySelectorAll('input, button')];
  const edge = e.shiftKey ? items[0] : items[items.length - 1];
  if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items[items.length - 1] : items[0]).focus(); }
});
