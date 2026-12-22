// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const $ = (id) => document.getElementById(id);
const prompt = window.guppyPermission;

Promise.all([prompt.info(), window.i18nReady]).then(([info]) => {
  $('question').textContent = t('permission.' + info.kind, { host: info.host });
  $('tab').textContent = info.title ? t('permission.tab', { title: info.title }) : '';
  $('tab').hidden = !info.title;
  document.title = t('permission.title');
  $('block').focus();
});

$('allow').addEventListener('click', () => prompt.answer('allow'));
$('block').addEventListener('click', () => prompt.answer('block'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); prompt.answer('dismiss'); } });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const items = [...document.querySelectorAll('button')];
  const edge = e.shiftKey ? items[0] : items[items.length - 1];
  if (document.activeElement === edge) { e.preventDefault(); (e.shiftKey ? items[items.length - 1] : items[0]).focus(); }
});
