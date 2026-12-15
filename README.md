# Guppy

Petit navigateur web minimaliste basé sur Electron : onglets, barre d'adresse intelligente (URL ou recherche), favoris, historique et sécurité de base. Le tout en JavaScript vanilla, sans étape de build.

## Dépôt

Code source et suivi des problèmes : https://github.com/MaitrePoisson/Guppy

## Installation et lancement

Prérequis : Node.js 20+ et npm.

```
npm install
npm start
```

## Raccourcis

| Action | Raccourci (Ctrl ↔ Cmd sur macOS) |
|---|---|
| Nouvel onglet / fermer l'onglet | `Ctrl+T` / `Ctrl+W` |
| Onglet suivant / précédent | `Ctrl+Tab` / `Ctrl+Maj+Tab` |
| Barre d'adresse | `Ctrl+L` |
| Rouvrir l'onglet fermé | `Ctrl+Maj+T` |
| Aller à l'onglet n° 1–8 / au dernier | `Ctrl+1`…`Ctrl+8` / `Ctrl+9` |
| Actualiser / sans le cache | `Ctrl+R` ou `F5` / `Ctrl+Maj+R` |
| Outils de développement | `F12` ou `Ctrl+Maj+I` |
| Page précédente / suivante | `Alt+←` / `Alt+→` |
| Zoom avant / arrière / taille réelle | `Ctrl+=` ou `Ctrl++` / `Ctrl+-` / `Ctrl+0` |
| Ajouter/retirer des favoris | `Ctrl+D` |
| Historique / favoris | `Ctrl+H` / `Ctrl+Maj+O` |

Livraison Windows : `npm run deliver` zippe `dist/win-unpacked` dans `deliverable/Guppy-win-x64.zip`.

Les pages internes sont `guppy://home`, `guppy://bookmarks`, `guppy://history` et `guppy://settings` (moteur de recherche, page d'accueil, restauration des onglets). Une adresse injoignable (DNS, connexion refusée, certificat) affiche `guppy://error` avec un bouton « Réessayer » ; un clic droit ouvre le menu contextuel (liens, copier/coller, précédent/actualiser, inspecter).

## Tests

```
npm test            # tests unitaires (node:test)
npm run test:e2e    # tests de bout en bout (Playwright pilotant Electron)
```

## Empaquetage

L'empaquetage utilise [electron-builder](https://www.electron.build/) (configuration : `electron-builder.yml`, icônes générées par `node tools/make-icons.js` dans `build/`). Les binaires sont écrits dans `dist/`.

| Commande | Résultat | Construit depuis |
|---|---|---|
| `npm run dist:dir` | `dist/win-unpacked/Guppy.exe` (dossier non installé, rapide) | Windows |
| `npm run dist:win` | installeur NSIS `Guppy Setup x.y.z.exe` + version portable `.exe` | Windows |
| `npm run dist:mac` | image disque `.dmg` | macOS uniquement |
| `npm run dist:linux` | `.AppImage` | Linux uniquement |
| `npm run dist` | cible de la plateforme courante | — |

Notes :
- Les builds ne sont pas signés (`signAndEditExecutable: false`) : Windows SmartScreen et macOS Gatekeeper afficheront un avertissement. Cela évite aussi le téléchargement de `winCodeSign`, qui exige les liens symboliques sous Windows.
- La première exécution télécharge Electron et NSIS (connexion réseau requise, puis mis en cache).
- `dist:mac` et `dist:linux` sont fournis comme configuration mais n'ont pas été construits ici (Windows seulement).

## Architecture

```
main.js  preload.js  index.html  renderer.js  styles.css    # fenêtre et interface (barre d'onglets, outils)
src/main/    tabs.js (onglets) · ipc.js (IPC validé) · url.js (omnibox) · store.js (JSON atomique)
             bookmarks.js · history.js · settings.js · protocol.js (guppy://) · security.js · shortcuts.js (menus)
src/internal/  pages guppy:// (accueil, favoris, historique, réglages)
tools/       make-icons.js (icônes), check-commits.js (convention de commits)
tests/       unit/ · e2e/ · fixtures/
```

- **Pourquoi JavaScript vanilla ?** L'interface tient en une barre d'onglets, une barre d'outils et quatre petites pages : React ou Tailwind ajouteraient une étape de build et des dépendances sans bénéfice. Résultat : démarrage rapide, code lisible, aucun bundler.
- **Pourquoi `WebContentsView` ?** C'est l'API actuelle d'Electron pour intégrer du contenu web dans une fenêtre (`BrowserView` est dépréciée, `<webview>` est déconseillée). Chaque onglet est une vue gérée par le process principal, empilée sous la barre d'interface : les pages web ne partagent jamais le renderer de l'interface.
- **Sécurité :** `contextIsolation`, `sandbox`, pas de `nodeIntegration` ; un preload minimal expose une API IPC dont tous les arguments sont validés côté main ; les fenêtres et navigations (`target=_blank`, schémas dangereux) et les permissions sont filtrées.
- **Données :** favoris, historique, réglages et session sont stockés en JSON dans le dossier utilisateur de l'application (`userData`).

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Kyllian. The copyright notice must be kept in all copies and derivative works.
