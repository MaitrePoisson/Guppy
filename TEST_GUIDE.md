# Guide de test — Guppy

## Lancer
- **Livraison Windows** : dézipper `deliverable/Guppy-win-x64.zip`, lancer `Guppy.exe` (aucune installation).
- **Depuis les sources** : `npm install` puis `npm start`.
- **Tests automatiques** : `bash .athanor/check.sh` (unitaires, empaquetage, e2e, convention de commits) ou `npm test` / `npm run test:e2e`.

## Raccourcis
| Action | Raccourci |
|---|---|
| Nouvel onglet / fermer / rouvrir le dernier fermé | `Ctrl+T` / `Ctrl+W` / `Ctrl+Maj+T` |
| Onglet suivant / précédent / n° 1–8 / dernier | `Ctrl+Tab` / `Ctrl+Maj+Tab` / `Ctrl+1`…`8` / `Ctrl+9` |
| Barre d'adresse | `Ctrl+L` |
| Actualiser / sans cache | `Ctrl+R` ou `F5` / `Ctrl+Maj+R` |
| Précédent / suivant | `Alt+←` / `Alt+→` |
| Zoom + / − / taille réelle | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Favori / favoris / historique | `Ctrl+D` / `Ctrl+Maj+O` / `Ctrl+H` |
| Outils de développement | `F12` |

## À tester à la main
1. Au lancement : une fenêtre sombre avec un onglet sur `guppy://home` (champ de recherche, favoris).
2. Saisir `exemple.fr` → ouvre `https://exemple.fr` ; saisir `poisson rouge` → recherche DuckDuckGo ; `localhost:3000` → http.
3. Ouvrir 3 onglets, passer de l'un à l'autre à la souris et avec `Ctrl+Tab` ; fermer le dernier → un nouvel onglet apparaît.
4. ◀ ▶ ⟳ : naviguer sur deux pages, revenir, avancer, recharger.
5. Étoile (ou `Ctrl+D`) : ajouter un favori, le retrouver dans `guppy://bookmarks` et sur l'accueil ; le retirer.
6. `Ctrl+H` : historique groupé par jour, filtre, suppression d'une entrée, « Tout effacer ».
7. Réglages (menu ⋮) : changer le moteur de recherche, la page d'accueil, désactiver la restauration des onglets.
8. Fermer puis relancer : favoris, historique, réglages et onglets ouverts sont restaurés.
9. Saisir une adresse injoignable (`http://localhost:9`, `domaine-inexistant.invalid`) → page « Impossible d'afficher cette page » avec « Réessayer » ; Précédent revient à la page d'avant ; rien dans l'historique.
10. Clic droit : sur un lien (nouvel onglet, copier l'adresse), sur un texte (copier), dans l'omnibox (couper/coller), sur la page (précédent, actualiser, inspecter).
11. Un lien `target="_blank"` s'ouvre dans un nouvel onglet ; `Ctrl+Maj+T` rouvre un onglet fermé ; `Ctrl+=` zoome.
12. Redimensionner à 600×400 : barre d'outils sans débordement, omnibox visible, onglets rétrécis.
13. Sécurité : une page web ne peut pas ouvrir `file:`, `javascript:` ni `guppy://` ; caméra/micro/géolocalisation sont refusés.
