// Gestion des onglets côté main : un WebContentsView par onglet, seul l'actif est attaché à la fenêtre.
const { WebContentsView } = require('electron');
const { resolveInput } = require('./url');
const { guardTab } = require('./security');

const UI_HEIGHT = 80; // barre d'onglets 36 + barre de navigation 44 (DESIGN.md §Interface)

function createTabManager(win, { settings, bookmarks, history, session, onUpdate }) {
  const tabs = new Map(); // id → { id, view, favicon }
  let nextId = 1;
  let activeId = null;

  const state = (t) => {
    const wc = t.view.webContents;
    const url = wc.getURL();
    return {
      id: t.id,
      title: wc.getTitle() || url || 'Nouvel onglet',
      url: url.replace(/^(guppy:\/\/[a-z]+)\/$/, '$1'), // guppy://home/ → guppy://home
      favicon: t.favicon,
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      active: t.id === activeId,
      bookmarked: bookmarks.has(url),
    };
  };
  const list = () => [...tabs.values()].map(state);
  const emit = () => { if (!win.isDestroyed()) onUpdate(list()); };

  function layout() {
    const t = tabs.get(activeId);
    if (!t || win.isDestroyed()) return;
    const [width, height] = win.getContentSize();
    t.view.setBounds({ x: 0, y: UI_HEIGHT, width, height: Math.max(0, height - UI_HEIGHT) });
  }

  function load(t, input) {
    const url = resolveInput(input, settings.get().searchEngine) || settings.get().homepage;
    // Un chargement interrompu (nouvelle navigation, stop) rejette la promesse : sans effet ici.
    t.view.webContents.loadURL(url).catch(() => {});
  }

  function activate(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Onglet inconnu : ${id}`);
    const prev = tabs.get(activeId);
    if (prev && prev !== t) win.contentView.removeChildView(prev.view);
    activeId = id;
    win.contentView.addChildView(t.view); // idempotent : remet la vue au premier plan
    layout();
    t.view.webContents.focus();
    emit();
  }

  function create(input) {
    const view = new WebContentsView({ webPreferences: { session, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    const t = { id: nextId++, view, favicon: null };
    tabs.set(t.id, t);
    const wc = view.webContents;
    wc.on('page-title-updated', (_e, title) => { history.setTitle(wc.getURL(), title); emit(); });
    wc.on('did-finish-load', () => history.add(wc.getURL(), wc.getTitle())); // cadre principal ; guppy:// et erreurs ignorés
    wc.on('page-favicon-updated', (_e, favicons) => { t.favicon = favicons[0] || null; emit(); });
    wc.on('did-start-navigation', (_e, _url, inPlace, isMain) => { if (isMain && !inPlace) { t.favicon = null; emit(); } });
    for (const ev of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page']) wc.on(ev, emit);
    guardTab(wc, { openTab: create });
    load(t, input || settings.get().homepage);
    activate(t.id);
    return t.id;
  }

  function close(id) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Onglet inconnu : ${id}`);
    const ids = [...tabs.keys()];
    const neighbour = ids[ids.indexOf(id) + 1] ?? ids[ids.indexOf(id) - 1];
    tabs.delete(id);
    if (!win.isDestroyed()) win.contentView.removeChildView(t.view);
    t.view.webContents.close(); // détruit le webContents (pas de fuite)
    if (tabs.size === 0) create(); // jamais zéro onglet : un nouvel onglet d'accueil
    else if (id === activeId) activate(neighbour);
    else emit();
  }

  function navigate(id, input) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Onglet inconnu : ${id}`);
    load(t, input);
    if (id === activeId) t.view.webContents.focus(); // le clavier retourne à la page après Entrée dans l'omnibox
  }

  const ACTIONS = {
    back: (wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack(),
    forward: (wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward(),
    reload: (wc) => wc.reload(),
    stop: (wc) => wc.stop(),
  };
  function action(id, name) {
    const t = tabs.get(id);
    if (!t) throw new Error(`Onglet inconnu : ${id}`);
    if (name === 'home') load(t, settings.get().homepage);
    else if (ACTIONS[name]) { ACTIONS[name](t.view.webContents); emit(); }
    else throw new Error(`Action inconnue : ${name}`);
  }

  // Onglet déjà ouvert sur cette page guppy:// → on l'active, sinon on en ouvre un.
  function openInternal(name) {
    const url = `guppy://${name}`;
    const found = list().find((t) => t.url === url);
    if (found) activate(found.id); else create(url);
  }

  function cycle(delta) {
    const ids = [...tabs.keys()];
    activate(ids[(ids.indexOf(activeId) + delta + ids.length) % ids.length]);
  }

  // Zoom de la vue active, borné 0.5–3 ; 0 = taille réelle.
  function zoom(dir) {
    const wc = tabs.get(activeId)?.view.webContents;
    if (!wc) return;
    wc.setZoomFactor(dir === 0 ? 1 : Math.min(3, Math.max(0.5, Math.round((wc.getZoomFactor() + dir * 0.1) * 10) / 10)));
  }

  // Onglets à rouvrir au prochain lancement : tout sauf l'accueil et les onglets vides ; `active` = rang parmi les gardés.
  function snapshot() {
    const kept = list().filter((t) => t.url && t.url !== 'guppy://home');
    return { urls: kept.map((t) => t.url), active: kept.findIndex((t) => t.active) };
  }

  // Rouvre une session sauvegardée (fichier non fiable : types, schémas et nombre revérifiés). false si rien à rouvrir.
  function restore(saved) {
    const urls = (Array.isArray(saved?.urls) ? saved.urls : []).filter((u) => typeof u === 'string' && u.length <= 2048 && /^(https?|file|guppy):/i.test(u)).slice(0, 50);
    const ids = urls.map((u) => create(u));
    if (ids[saved?.active] !== undefined) activate(ids[saved.active]);
    return ids.length > 0;
  }

  // Favori de la page de l'onglet actif : titre et URL pris ici, jamais fournis par le renderer.
  function toggleBookmark() {
    const t = list().find((x) => x.active);
    if (!t) throw new Error('aucun onglet actif');
    const on = bookmarks.toggle(t.url, t.title);
    emit();
    return on;
  }

  for (const ev of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);

  const idOf = (wc) => [...tabs.values()].find((t) => t.view.webContents === wc)?.id;

  return { create, close, activate, navigate, action, list, idOf, refresh: emit, openInternal, cycle, zoom, toggleBookmark, snapshot, restore };
}

module.exports = { createTabManager, UI_HEIGHT };
