// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const q = document.getElementById('q');
const find = window.guppyFind;
const select = () => { q.focus(); q.select(); };

q.addEventListener('input', () => find.search(q.value));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); find.close(); }
  else if (e.key === 'Enter' && e.target === q) { e.preventDefault(); find.next(!e.shiftKey); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); select(); }
});
const toggle = document.getElementById('case');
const setCase = (on) => { toggle.setAttribute('aria-pressed', String(on)); find.matchCase(on); };
toggle.addEventListener('click', () => setCase(toggle.getAttribute('aria-pressed') !== 'true'));
document.getElementById('prev').addEventListener('click', () => find.next(false));
document.getElementById('next').addEventListener('click', () => find.next(true));
document.getElementById('close').addEventListener('click', () => find.close());
const listeners = [
  find.onResult((text) => { document.getElementById('count').textContent = text; }),
  find.onOptions((o) => toggle.setAttribute('aria-pressed', String(o.matchCase))),
  find.onFocus(select),
];
Promise.all(listeners.map((off) => off.ready)).then(() => window.__TAURI__.core.invoke('find_ready'));
