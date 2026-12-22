// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const $ = (id) => document.getElementById(id);
const prompt = window.guppyPermission;

prompt.info().then((info) => {
  $('host').textContent = info.host;
  $('kind').textContent = info.kind;
  $('allow').focus();
});

$('allow').addEventListener('click', () => prompt.answer('allow'));
$('block').addEventListener('click', () => prompt.answer('block'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); prompt.answer('dismiss'); } });
