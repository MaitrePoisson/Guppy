// Copyright (c) 2026 Maître Poisson.
// All rights reserved except under the conditions of the LICENSE file.
const q = document.getElementById('q');
const palette = window.guppyPalette;
const select = () => { q.focus(); q.select(); };

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.preventDefault(); palette.close(); }
});
const listeners = [palette.onFocus(select)];
Promise.all(listeners.map((off) => off.ready)).then(() => window.__TAURI__.core.invoke('palette_ready'));
