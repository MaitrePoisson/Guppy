// Menu contextuel (clic droit) : liens, édition, navigation. Sans `openTab` (fenêtre d'interface) : édition seule.
const { Menu, clipboard } = require('electron');

function attachContextMenu(wc, win, { openTab, reload } = {}) {
  wc.on('context-menu', (_e, p) => {
    const link = openTab && /^https?:\/\//i.test(p.linkURL);
    const edit = p.isEditable
      ? [{ role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' }]
      : p.selectionText ? [{ role: 'copy', label: 'Copier' }] : [];
    const nav = openTab ? [
      { label: 'Précédent', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Suivant', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Actualiser', click: reload },
      { type: 'separator' },
      { label: 'Inspecter', click: () => wc.inspectElement(p.x, p.y) },
    ] : [];
    const groups = [
      link ? [{ label: 'Ouvrir le lien dans un nouvel onglet', click: () => openTab(p.linkURL) }, { label: "Copier l'adresse du lien", click: () => clipboard.writeText(p.linkURL) }] : [],
      edit,
      nav,
    ].filter((g) => g.length);
    if (!groups.length) return;
    const items = groups.flatMap((g, i) => (i ? [{ type: 'separator' }, ...g] : g));
    Menu.buildFromTemplate(items).popup({ window: win });
  });
}

module.exports = { attachContextMenu };
