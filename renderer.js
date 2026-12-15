// Interface : barre d'onglets (M5) ; la barre de navigation est remplie au jalon M6.
const tabbar = document.getElementById('tabbar');
const tabsEl = Object.assign(document.createElement('div'), { id: 'tabs' });
const newBtn = Object.assign(document.createElement('button'), { id: 'newtab', title: 'Nouvel onglet', ariaLabel: 'Nouvel onglet' });
newBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
newBtn.onclick = () => window.guppy.tabs.create();
tabbar.append(tabsEl, newBtn);

const CLOSE_SVG = '<svg viewBox="0 0 16 16" width="10" height="10"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const els = new Map(); // id → élément d'onglet (réutilisé d'une mise à jour à l'autre)

function makeTab(id) {
  const el = document.createElement('div');
  el.className = 'tab';
  el.dataset.id = id;
  el.innerHTML = '<span class="spinner"></span><img class="favicon" alt=""><span class="title"></span><button class="close" title="Fermer l\'onglet" aria-label="Fermer l\'onglet"></button>';
  el.querySelector('.close').innerHTML = CLOSE_SVG;
  el.querySelector('.favicon').onerror = (e) => { e.target.hidden = true; };
  el.addEventListener('click', () => window.guppy.tabs.activate(id));
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // pas d'autoscroll
  el.addEventListener('auxclick', (e) => { if (e.button === 1) window.guppy.tabs.close(id); });
  el.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); window.guppy.tabs.close(id); });
  return el;
}

function render(list) {
  const ids = new Set(list.map((t) => t.id));
  for (const [id, el] of els) if (!ids.has(id)) { el.remove(); els.delete(id); }
  list.forEach((t, i) => {
    let el = els.get(t.id);
    if (!el) { el = makeTab(t.id); els.set(t.id, el); }
    if (tabsEl.children[i] !== el) tabsEl.insertBefore(el, tabsEl.children[i] || null);
    el.classList.toggle('active', t.active);
    el.classList.toggle('loading', t.loading);
    el.title = t.title;
    el.querySelector('.title').textContent = t.title;
    const img = el.querySelector('.favicon');
    if (img.getAttribute('src') !== (t.favicon || '')) { img.hidden = !t.favicon; if (t.favicon) img.src = t.favicon; else img.removeAttribute('src'); }
  });
}

window.guppy.tabs.onUpdate(render);
window.guppy.tabs.list().then(render);
document.documentElement.dataset.ready = 'true';
