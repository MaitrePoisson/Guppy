# Journal des modifications

Version française de [CHANGELOG.md](CHANGELOG.md) : même structure, même contenu. Elle sert de texte français aux versions publiées sur GitHub (section « Français »). Les versions antérieures à la 1.18.0 ne sont pas traduites ici.

## [Unreleased]

### Ajouté

- QR code de la page : affiche l’adresse en cours sous forme de code à scanner avec votre téléphone, depuis le menu ou la palette de commandes.
- Une page « À propos de Guppy » (guppy://about), dans le menu et la palette : version et créateur, tous les raccourcis clavier, un petit guide et les notes de version.
- Le texte surligné se cherche depuis le clic droit : « Rechercher avec » votre moteur ouvre les résultats dans un nouvel onglet.
- Une vidéo peut flotter dans sa propre fenêtre, au premier plan : bouton dans la barre d’adresse quand l’onglet a du son, « Vidéo flottante » dans le menu de l’onglet, ou Alt+P.

## [1.23.0] - 2026-12-31

### Ajouté

- Les onglets peuvent être épinglés par clic droit : réduits à leur icône à gauche, ils ignorent Ctrl+W, le clic milieu et « Fermer les autres », et reviennent au redémarrage.

## [1.22.1] - 2026-12-30

### Corrigé

- La palette de commandes, la recherche dans la page, le presse-papiers ou les suggestions, fermés pendant leur ouverture, ne restent plus bloqués à l’écran.

## [1.22.0] - 2026-12-30

### Modifié

- L’historique est gardé en mémoire : ouvrir une page et taper dans la barre d’adresse demandent bien moins de travail.
- Les onglets restaurés se chargent quand vous les ouvrez : seul l’onglet affiché se charge au démarrage.
- Les favoris et les paramètres sont gardés en mémoire : la barre d’onglets ne les relit plus sur le disque pour chaque onglet.
- Une limite de mémoire (2 Go par défaut) met en veille les onglets les plus anciens, et un site peut rester éveillé depuis le menu de l’onglet.

### Corrigé

- Une page ouverte juste après un téléchargement n’est plus remplacée par une page d’erreur.

## [1.21.0] - 2026-12-30

### Ajouté

- Barre de favoris : glissez une entrée pour la déplacer, ou déposez-la sur un dossier pour l’y ranger.
- Onglets : glissez-en un hors de la barre et la nouvelle fenêtre suit la souris ; lâchez-la sur la barre d’onglets d’une autre fenêtre pour l’y ranger.
- Page d’accueil : un bouton « Modifier » pour choisir, ajouter, renommer, retirer et réordonner les huit raccourcis sans toucher aux favoris.
- Thèmes : image de fond et couleur principale pour la fenêtre et les pages guppy://, quatre thèmes fournis, les vôtres, et des fichiers `.guppytheme` pour les partager.
- Import depuis Chrome ou Edge en un clic (favoris du profil choisi et historique de cet ordinateur), dans les paramètres et au premier démarrage.
- Favoris : logos des sites dans la barre, la page des favoris et l’accueil, repris de Chrome et d’Edge puis mis à jour en naviguant.
- Onglets : un haut-parleur montre l’onglet qui fait du bruit ; un clic, ou le menu de l’onglet, coupe son son.

### Modifié

- Barre de favoris : les dossiers s’ouvrent dans un menu Guppy avec les logos des sites, et un clic droit sur une entrée propose de l’ouvrir dans un nouvel onglet, de la renommer sur place ou de la supprimer.
- Page d’accueil : une horloge, la recherche, une rangée de huit sites, et le bloqueur, la mémoire et les notes derrière des boutons en bas, avec un raccourci vers les thèmes.
- La barre de favoris s’affiche d’elle-même dès qu’il y a un favori, sauf si vous l’avez masquée.
- Page des favoris : dossiers sur le côté et liste compacte, avec les actions sur la ligne survolée.

### Corrigé

- Windows : le glisser-déposer des onglets et des favoris à la souris fonctionne.
- Premier démarrage : l’import d’un fichier de favoris n’est plus refusé comme fichier non valide.
- Zoom : Ctrl + molette pouvait ne rien faire sur une page qui venait de s’ouvrir.
- Thèmes : un changement fait pendant l’ouverture d’une page pouvait être ignoré par cette page.

## [1.20.0] - 2026-12-28

### Ajouté

- Paramètres : la sélection glisse comme de l’eau d’un choix à l’autre.
- Moteurs de recherche : chacun affiche son logo dans les paramètres et la configuration de départ.
- Navigateur par défaut : Guppy s’inscrit auprès de Windows, ouvre les liens reçus, et les paramètres mènent au choix dans Windows.
- Paramètres : effacer l’historique, les cookies et données de sites ou le cache sur une période au choix.
- Barre d’adresse : suggestions tirées des favoris et de l’historique pendant la saisie (favoris seuls en fenêtre privée) ; flèches pour choisir, Échap pour fermer.

### Corrigé

- Paramètres : choisir une catégorie dans l’en-tête ne laisse plus la précédente sélectionnée.

## [1.19.0] - 2026-12-28

### Modifié
- Paramètres : nouvelle présentation en tuiles, catégories en haut ; Bing, Brave, Qwant, Ecosia et Startpage s’ajoutent à DuckDuckGo et Google comme moteurs de recherche.
- Menu : plus d’espace vide sous la dernière entrée, et des coins légèrement arrondis, sans fond qui dépasse autour.
- Identité : nouveau logo (un poisson blanc sur dégradé corail) pour les pages et l’icône de l’application, et le mot *Guppy* en Sora.
- Apparence : le motif d’écailles derrière la barre d’onglets, les pages internes et les petites fenêtres est retiré ; il ressemblait à du grain.
- Mises à jour : Guppy lit la dernière release GitHub et ne télécharge l’installeur que si vous le demandez ; le fichier est vérifié par son SHA-256 au lieu d’une signature.
- Publication : le texte d'une release est désormais en anglais puis en français (les sections de la version dans `CHANGELOG.md` et `CHANGELOG.fr.md`), avec le SHA-256 de chaque fichier joint tout en bas, une ligne `nom  hash` par fichier. `npm run release:bump` met à jour les deux journaux et `npm run release:publish` refuse une version sans notes françaises.

### Ajouté

- Premier démarrage : quatre étapes (langue, moteur de recherche, apparence et confidentialité, favoris) que l’on peut passer, et *Revoir la configuration de départ* dans les paramètres.
- Paramètres : *Mises à jour passées* liste les versions publiées avec leurs notes, dans la langue du navigateur quand la version les propose.

### Corrigé

- Désinstallation : la suppression des données efface aussi le profil laissé par l’ancienne version, une réinstallation ne rouvre donc plus les anciens onglets.

## [1.18.0] - 2026-12-28

### Modifié
- Page des réglages : refonte. Quatre catégories (Général, Confidentialité, Personnalisation, Système) avec une colonne de navigation (une rangée défilante dans une fenêtre étroite), un libellé et une courte aide à gauche et le contrôle à droite de chaque réglage, des interrupteurs pour les options activées/désactivées, des choix segmentés pour le moteur de recherche et le thème, et « Tout effacer » des permissions dans une zone séparée qui demande un second clic (*Confirmer*). Aucun réglage n'a été ajouté, retiré ni renommé, et les valeurs enregistrées s'affichent comme avant.
- Tests : `settings-design.spec.js` vérifie que chaque réglage enregistré a un contrôle étiqueté, que les valeurs enregistrées s'affichent inchangées, et que la page n'a aucun débordement horizontal et un contraste du texte d'au moins 4,5:1 en clair et en sombre, à 1280 et 480 px, en anglais et en français.

## [1.17.1] - 2026-12-27

### Modifié
- Publications : le workflow de publication lance d'abord les tests unitaires et ne publie rien si l'un échoue ; un test fige le nom des fichiers publiés.

## [1.17.0] - 2026-12-27

### Ajouté
- Tableau de bord : trois cartes sur la page d'accueil. *Bloqueur* affiche les traceurs bloqués pendant la session et au total (`blockstats.json`) avec une estimation de la bande passante économisée ; *Mémoire* affiche la mémoire privée de chaque onglet, le plus lourd en premier, avec un bouton *Mettre tous les onglets en veille* ; *Notes* est un bloc-notes enregistré automatiquement (`notes.json`, 20 000 caractères au plus). La page se rafraîchit toutes les 3 secondes, ne fait aucune requête réseau et existe en anglais et en français.
- Commandes réservées aux pages internes : `dashboard_blocker`, `dashboard_memory`, `dashboard_sleep_all`, `notes_get` et `notes_set` ; une page web est refusée. La méthode et ses limites sont dans `docs/DASHBOARD.md`.
- Tests de bout en bout des trois cartes (`tests/e2e/dashboard.spec.js`).
- Harpon, un capteur de pages local : un clic droit sur une page ou une sélection, **Harpon**, la copie en Markdown propre ou l'épingle dans un panneau flottant au-dessus des onglets (`Ctrl+Shift+H`, le menu ⋮ ou la palette). Le texte passe par l'extracteur du mode lecture, est converti par un module Rust sans dépendance (tableaux, blocs de code, listes, liens, entités), confirmé par une bulle, et limité à 4 Mo lus, 1 Mo écrit et 400 Ko par élément épinglé. Le panneau se déplace, se redimensionne (souris ou clavier), se replie, copie et désépingle ; 50 éléments sont gardés dans `clips.json`, en mémoire seulement pour les fenêtres privées. Rien n'est envoyé et aucun texte capturé n'est journalisé. Détails dans `docs/HARPON.md`.
- Commandes du panneau (`clip_list`, `clip_copy`, `clip_remove`, `clip_panel_*`), refusées aux pages web, avec leurs tests de bout en bout.
- Mises à jour : un test vérifie que les versions sont comparées comme des nombres, et un tableau de `docs/UPDATES.md` compare le système à la mise à jour d'un fichier unique.
- Inspecteur Guppy : `F12` (aussi dans le menu ⋮ et la palette) ouvre un panneau compact sous la page, ou à sa droite, sans jamais la recouvrir. *Réseau* liste les 500 dernières requêtes avec taille, durée et verdict du bloqueur ; *Console* garde les 500 derniers messages et évalue du JavaScript dans la page ; *Budget* totalise le poids, les requêtes, les traceurs bloqués et les domaines tiers depuis la dernière navigation, avec la mémoire approximative de l'onglet. `Ctrl+Shift+I` ouvre toujours les outils natifs. Voir `docs/DEVTOOLS.md`.
- Bloqueur : **Bloquer le domaine** / **Autoriser** sur une requête de l'Inspecteur ajoute une règle personnelle (200 domaines au plus par liste, `domain-rules.json`, en mémoire seulement en fenêtre privée) ; le détail de la ligne montre la règle à l'origine du verdict.
- Tests de bout en bout de l'Inspecteur.

### Modifié
- Installateur : l'assistant Windows propose l'anglais et le français et suit la langue de Windows ; le fichier est publié sous le nom `Guppy-Setup-1.17.0.exe`.

### Corrigé
- Inspecteur : l'en-tête ne se chevauche plus avec le panneau à droite ; une requête bloquée n'a plus de faux statut 403 et ne figure plus sous *Erreurs* ; les réponses en cache affichent *(cache)* ; la Console prévisualise les objets, tableaux et maps et applique `%s %d %i %f %o %O %c` ; les lignes évaluées sont répétées ; une rafale de `F12` ne laisse plus de panneau caché ; un journal réseau vide invite à recharger la page.
- Bloqueur : la règle personnelle la plus précise l'emporte ; une règle créée en fenêtre privée y reste et est oubliée à sa fermeture.

## [1.16.0] - 2026-12-25

### Modifié
- Menu : il suit les couleurs de la fenêtre privée, resserre ses lignes dans une fenêtre basse et ne reste plus à l'écran après deux clics rapides ; la croix fonctionne aussi tout au coin de la fenêtre ; une adresse comme `guppy://home?x=1` laisse aussi la barre d'adresse vide.
- Menu : le bouton ⋮ ouvre désormais un panneau propre à Guppy au lieu du menu natif : il se place sous le bouton et ne sort jamais de la fenêtre ; un second clic, `Échap`, un clic ailleurs, un changement d'onglet ou un redimensionnement le ferment. Chaque entrée a une icône, les raccourcis sont grisés à droite, la ligne Zoom a ses trois boutons et le clavier fonctionne comme dans un menu système.
- Fenêtre : sans barre de titre, la fenêtre se redimensionne toujours par chaque bord et chaque coin ; l'ancrage Win+flèches et la taille minimale de 600 × 400 sont conservés.
- Fenêtre : la barre de titre native a disparu ; la barre d'onglets touche le haut de la fenêtre et porte les boutons réduire, agrandir/restaurer et fermer, et sa zone vide déplace la fenêtre.
- Intégration continue : les tests unitaires et les cinq contrôles du dépôt sont lancés à chaque envoi et à chaque demande de fusion.
- Documentation : `docs/MIGRATION.md` explique pourquoi `build/` et `tools/build-electron-baseline.js` sont conservés.
- Apparence : le thème clair devient celui par défaut, quel que soit le réglage du système ; le thème sombre reste un choix des réglages et de la palette.
- Apparence : nouvelle identité originale, « Lagon » : palette sarcelle et corail, polices Fraunces et Figtree intégrées, 16 icônes, motif d'écailles, boutons autocollants et cartes en forme de nageoire.
- Apparence : les pages d'accueil et d'erreur montrent une illustration originale de guppy.
- Apparence : animations d'entrée discrètes, coupées quand les mouvements réduits sont demandés.
- Code : `tabs.rs` et `webview2.rs` sont découpés en modules, sans changement de comportement.

### Ajouté
- Fenêtre : `window.guppy.frame` permet à l'interface d'une fenêtre de la piloter ; chaque commande n'agit que sur la fenêtre appelante et une page web est refusée.
- Documentation : captures « après » de la refonte Lagon et deux planches avant/après dans le README.
- Tests : le contrôle du contraste et des débordements couvre les deux thèmes.

### Corrigé
- Interface : le champ d'adresse a une bordure visible en thème sombre.

## [1.15.3] - 2026-12-24

### Ajouté
- Documentation : captures d'écran de la version 1.15.2 dans `docs/screenshots/before/`.

## [1.15.2] - 2026-12-24

### Corrigé
- Mises à jour : une vérification programmée n'efface plus le message « Échec de la mise à jour » avant la fin de sa minute ; le retour à « Redémarrer pour mettre à jour » n'est plus perdu après un échec d'installation.
- Réglages : *Vérifier* est aussi indisponible quand une mise à jour est disponible ou prête ; il garde le focus pendant son travail ; l'état n'est plus annoncé à chaque pour cent d'un téléchargement.

## [1.15.1] - 2026-12-24

### Modifié
- Documentation : `docs/UPDATES.md` décrit les états de mise à jour, les erreurs, les délais, les nouvelles tentatives et les limites du système.

## [1.15.0] - 2026-12-24

### Ajouté
- Réglages : *Mises à jour* a un bouton **Vérifier** et une ligne d'état (vérification, à jour avec l'heure, mise à jour disponible, progression, redémarrage, installation ou cause d'un échec en clair), en anglais et en français.

## [1.14.2] - 2026-12-24

### Modifié
- Mises à jour : la page `guppy://settings` peut lire l'état des mises à jour et lancer une vérification ; l'installation reste réservée à la barre d'outils.

## [1.14.1] - 2026-12-24

### Modifié
- Mises à jour : un échec explique sa cause en clair (pas de connexion, serveur trop lent ou en panne, téléchargement interrompu, signature non vérifiée, installation échouée).

## [1.14.0] - 2026-12-24

### Modifié
- Mises à jour : *Redémarrer pour mettre à jour* affiche désormais *Installation…* ; un second clic est ignoré et un échec garde le paquet téléchargé pour réessayer.

## [1.13.10] - 2026-12-24

### Modifié
- Mises à jour : un nouveau test de bout en bout fait tourner le vrai système de mise à jour contre un serveur local qui échoue volontairement.

## [1.13.9] - 2026-12-24

### Corrigé
- Mises à jour : une vérification est limitée à 20 secondes et un téléchargement à 15 minutes ; être hors ligne lors d'une vérification programmée n'affiche plus d'échec et elle est retentée 15 minutes plus tard, 3 fois au plus.

## [1.13.8] - 2026-12-24

### Corrigé
- Mises à jour : couper les mises à jour automatiques pendant une vérification ou un téléchargement l'annule ; les réactiver relance une vérification.

## [1.13.7] - 2026-12-24

### Modifié
- Mises à jour : nettoyage interne du code, les variantes de test sortent du code de production.

## [1.13.6] - 2026-12-24

### Modifié
- Mises à jour : les échecs sont classés par type à partir des variantes d'erreur et non du texte du message.

## [1.13.5] - 2026-12-24

### Corrigé
- Tests : le contrôle des clés de traduction lit aussi les sous-dossiers Rust.

## [1.13.4] - 2026-12-24

### Modifié
- Mises à jour : le code est découpé en modules ; les adresses contenant des tabulations, retours à la ligne ou barres obliques inverses sont refusées.

## [1.13.3] - 2026-12-24

### Corrigé
- Mode lecture : le vrai titre de l'article est conservé, les pages écrites de droite à gauche sont bien disposées et une adresse sans page web ne piège plus l'onglet.

### Modifié
- Mode lecture : le bouton indique `Ctrl+Alt+R`, la barre de lecture reste visible au défilement, les intertitres se distinguent et les images ne dépassent jamais 90 % de la hauteur de la fenêtre.

## [1.13.2] - 2026-12-24

### Ajouté
- Guide du mode lecture : `docs/READER.md` décrit les gestes, les réglages et les limites.

## [1.13.1] - 2026-12-24

### Modifié
- Accessibilité du mode lecture : le clavier atteint la barre de lecture avant les liens de l'article, l'article reçoit le focus à l'ouverture, les tableaux larges ne sont plus écrasés et le contraste choisi reste visible en mode couleurs forcées.

## [1.13.0] - 2026-12-24

### Ajouté
- Bouton du mode lecture : après l'étoile, il ouvre et ferme la vue ; il est désactivé sur l'accueil, les pages internes et les pages d'erreur.

## [1.12.0] - 2026-12-24

### Ajouté
- Taille et contraste de lecture : `A-` / `A+` font varier le texte de 14 à 28 px, et un choix Normal / Contraste élevé est appliqué partout et conservé.
- Accès au mode lecture : `Ctrl+Alt+R`, l'entrée **Mode lecture** du menu ⋮ et l'action de la palette de commandes.

## [1.11.0] - 2026-12-24

### Ajouté
- Couleurs et mise en page du mode lecture : variables dédiées (clair, sombre et contraste élevé), une colonne de 60 caractères, liens soulignés, code et tableaux défilants.

## [1.10.6] - 2026-12-24

### Ajouté
- Page du mode lecture : l'article est reconstruit à partir d'une liste blanche (aucun script ni style ne survit), les images sont chargées sans référent, et un bouton et `Échap` quittent la vue.

### Corrigé
- Le filtre publicitaire s'applique aux images du mode lecture.

## [1.10.5] - 2026-12-24

### Ajouté
- Mécanique du mode lecture : bascule de l'onglet actif vers sa vue de lecture et retour (pas encore de bouton visible).

## [1.10.4] - 2026-12-24

### Ajouté
- Préparation du mode lecture : stockage des articles en mémoire et adresses `guppy://reader`.

## [1.10.3] - 2026-12-24

### Corrigé
- Le contrôle de la convention des commits ignore le sujet trop long d'un ancien commit.

## [1.10.2] - 2026-12-24

### Ajouté
- Préparation du mode lecture : le script qui extrait le contenu principal d'une page, avec ses tests sur dix pages.

### Corrigé
- Le test d'import / export des favoris attend désormais que la page soit prête.

## [1.10.1] - 2026-12-23

### Corrigé
- Vue partagée : cliquer l'autre volet l'active aussitôt même avec la recherche ouverte ; le rapport des volets est conservé dans une fenêtre étroite ; la bande sous la barre d'outils se redessine à chaque redimensionnement ; un lecteur d'écran annonce le volet actif.
- Ajout d'un test de relecture indépendant de la vue partagée.

## [1.10.0] - 2026-12-23

### Ajouté
- Documentation de la vue partagée (`docs/SPLIT.md`) et captures de bout en bout.

### Corrigé
- Vue partagée : la bande de 3 px ne reste plus dessinée quand la fenêtre devient trop étroite.

## [1.9.1] - 2026-12-23

### Corrigé
- Cas limites de la vue partagée : fermer ou déplacer un des deux onglets termine la vue ; une page en plein écran couvre la fenêtre puis la vue revient ; sous 406 px seul le volet actif est affiché ; les deux onglets de la vue ne sont jamais mis en veille.

## [1.9.0] - 2026-12-23

### Ajouté
- Interface de la vue partagée : les deux onglets sont marqués dans la barre, une bande de 3 px montre la largeur de chaque volet, et le menu de l'onglet propose **Ouvrir en vue partagée** et **Fermer la vue partagée**.

## [1.8.0] - 2026-12-23

### Ajouté
- Séparateur de la vue partagée : une barre de 6 px entre les volets ; la faire glisser redimensionne les deux pages, un double-clic revient à 50 / 50.

## [1.7.0] - 2026-12-23

### Ajouté
- Vue partagée : `Ctrl+Shift+S` (ou le menu ⋮) affiche l'onglet actif à gauche et le suivant à droite dans la même fenêtre ; le même raccourci la ferme sans fermer d'onglet.

## [1.6.1] - 2026-12-23

### Modifié
- Préparation de la vue partagée : modèle des deux onglets côte à côte (rien n'est encore visible).

## [1.6.0] - 2026-12-23

### Ajouté
- Palette de commandes : `Ctrl+K` cherche dans les onglets, les favoris et l'historique et propose quatre actions : nouvelle fenêtre privée, mettre les onglets en veille, changer de thème et vider le cache. Voir `docs/PALETTE.md`.
- Thème clair : nouveau réglage `theme`, dans les réglages et la palette.
- Publication des versions : `npm run release:publish` crée l'étiquette et la publication GitHub avec les notes, les installateurs et leurs sommes SHA-256.
- Un workflow crée la publication quand une étiquette `vX.Y.Z` est envoyée.
- Règle *Une publication à chaque jalon* et outil de montée de version.

## [1.5.0] - 2026-12-23

La version 1.4.0 n'a jamais été publiée : cette publication contient tout ce qui figure sous 1.4.0.

### Ajouté
- Navigation privée : `Ctrl+Shift+N` ouvre une fenêtre avec son propre profil, effacé à sa fermeture. Historique, cookies, stockage des sites, cache, liste des téléchargements, identifiants, niveaux de zoom et autorisations n'y sont jamais écrits sur le disque. Les fichiers téléchargés et les favoris sont conservés volontairement.
- Une fenêtre privée est signalée par une étiquette *Privé*, une barre d'onglets teintée et son titre ; les profils laissés par un plantage sont nettoyés au démarrage suivant.
- Contrôles : tests de bout en bout et Rust de la navigation privée. Détails dans `docs/PRIVATE.md`.

## [1.4.0] - 2026-12-23

### Ajouté
- Zoom par site : chaque site garde son niveau (30 à 500 %, par pas de 10 %), réglé avec `Ctrl+=`, `Ctrl+-`, `Ctrl+0` ou `Ctrl` + molette, et réappliqué après un redémarrage.
- Contrôles : 387 tests Rust et les tests de bout en bout `zoom` et `zoom-review`.
- Autorisations des sites : caméra, micro, position et notifications peuvent être autorisés, bloqués ou demandés pour chaque site. Une fenêtre pose la question et retient la réponse ; un cadenas dans la barre d'adresse permet de la changer ; `guppy://settings` liste les choix enregistrés.
- Contrôles : 365 tests Rust et le test de bout en bout `permissions`.
- Blocage des publicités et des traceurs : les requêtes vers ces domaines sont refusées avant d'atteindre le réseau. La page que vous ouvrez n'est jamais bloquée. Listes écrites pour Guppy (390 règles et 107 domaines), sans règles cosmétiques ni mise à jour des listes.
- Un compteur dans la barre d'adresse indique les requêtes bloquées sur la page ; un clic permet de désactiver le blocage pour ce site.
- Réglages : un interrupteur pour le blocage et une liste de sites exemptés.
- Contrôles : 335 tests Rust et le test de bout en bout `adblock`.
- Refonte visuelle : un seul thème pour toutes les pages et fenêtres, avec focus visible, contraste AA, fenêtres étroites, mouvements réduits et couleurs forcées. Voir `docs/THEME.md`.
- Contrôles : `tools/check-theme.js` et les tests de bout en bout `theme` et `theme-review`.

### Modifié
- Le zoom par onglet (50 à 300 %) est remplacé par le zoom par site.
- Les demandes de caméra, micro, position et notifications ne sont plus refusées d'office : elles suivent le choix enregistré pour le site. Les autres autorisations restent refusées.
- La licence passe de MIT à une licence à sources disponibles, non commerciale, au nom de Maitre Poisson (`LICENSE`, `LICENSE.fr`) ; les versions v1.0.0 à v1.3.0 gardent la licence MIT pour les copies déjà distribuées.
- README actualisé pour la version Rust.

## [1.3.0] - 2026-12-20

### Modifié
- Guppy fonctionne désormais avec Tauri 2 et WebView2 au lieu d'Electron. Mesuré avec 20 onglets face à la 1.2.0 : installateur de 4,2 Mio au lieu de 116,1 Mio (-96 %), dossier installé de 6,7 Mio au lieu de 359,9 Mio (-98 %), mémoire privée de 443,9 Mio au lieu de 467,8 Mio avec tous les onglets chargés (-5 %) et 201,2 Mio une fois les onglets inactifs en veille (-57 %). WebView2 fait partie de Windows et n'est pas compté.
- Les mises à jour automatiques sont vérifiées par une signature minisign ; une 1.2.0 installée trouve cette version, se remplace dans le même dossier et garde ses données. Voir `docs/UPDATES.md`.
- Le dossier des données devient `%APPDATA%\org.guppy.browser` : favoris, historique, réglages, téléchargements et session y sont copiés au premier lancement. Les cookies ne peuvent pas être convertis : reconnectez-vous aux sites.
- L'installateur est construit avec NSIS, par utilisateur et sans droits d'administrateur ; le zip portable contient `Guppy.exe` et un court `README.txt`.
- Les demandes d'autorisation web sont refusées. NTLM et Negotiate sont gérés par WebView2.

### Ajouté
- Veille des onglets : un onglet inactif est fermé après 30 minutes (réglable) et rechargé quand on le sélectionne.
- Instance unique : relancer Guppy ramène la fenêtre existante.
- Les builds Windows sont signés avec Authenticode quand les certificats sont fournis. Voir `docs/SIGNING.md`.
- Mesures de mémoire et de taille, et contrôles qui gardent le dépôt sans commentaires, sans Electron et sans texte français dans le code.

### Corrigé
- Un onglet déplacé pendant sa veille est réveillé ; les adresses `guppy://` sont strictes.
- Un téléchargement interrompu est marqué comme tel et son fichier partiel est supprimé ; un second téléchargement du même clic n'est plus perdu.
- Une page web ne peut plus atteindre les commandes de l'application.
- La barre de recherche et le bouton de mise à jour ne ratent plus un événement pendant leur chargement.
- Les liens `mailto:` et `tel:` vont au système ; `file:`, `javascript:` et les schémas inconnus ne s'ouvrent jamais.

## [1.2.0] - 2026-12-16

### Ajouté
- Recherche dans la page (`Ctrl+F`) : surlignage, compteur `n sur N`, `Entrée` / `Maj+Entrée` et `Échap`.
- Barre de favoris sous la barre d'adresse, avec dossiers et menus contextuels.
- Choix de la langue au premier lancement et dans les réglages, appliqué aussitôt.
- Traductions centralisées, avec des tests qui détectent les textes dans la mauvaise langue.
- Anglais et français.
- Onglets réordonnables par glissement ou au clavier ; `Ctrl+N` ouvre une fenêtre ; un onglet passe d'une fenêtre à l'autre sans recharger la page.
- Dossiers de favoris, renommage, tri et suppression ; import et export au format HTML Netscape.
- Téléchargements : `guppy://downloads` avec progression, pause, reprise, annulation et historique.
- Authentification HTTP (Basic et Digest, proxys compris) ; aucun mot de passe n'est écrit sur le disque.
- Builds Windows signés quand les certificats sont fournis.
- Mises à jour automatiques, avec un bouton discret et un réglage pour les couper.

### Corrigé
- La page des favoris ne déborde plus dans une petite fenêtre ; les longues adresses passent à la ligne sur la page d'erreur ; la barre d'onglets défile à la molette.
- L'absence de publication (404) n'est plus affichée comme un échec de mise à jour.
- Les programmes et scripts téléchargés sont montrés dans leur dossier au lieu d'être exécutés.

### Modifié
- Le fichier des favoris devient un arbre ; l'ancien format est converti sans perte.
- La session enregistrée est celle de la dernière fenêtre fermée.

## [1.1.0] - 2026-12-16

### Ajouté
- Installateur Windows `GuppySetup.exe` : par utilisateur, sans droits d'administrateur, dossier modifiable, raccourcis et désinstallation propre.
- Test de l'installateur (`node tools/test-installer.js`).
- Fichiers open source : licence MIT, guide de contribution, politique de sécurité.

### Modifié
- Tout le projet est désormais en anglais.
- `npm run deliver` construit l'installateur puis remplit `deliverable/`.

### Retiré
- La cible portable Windows (le zip de l'application reste).

## [1.0.0] - 2026-12-15

### Ajouté
- Onglets : ouvrir, fermer, changer, réordonner, rouvrir l'onglet fermé, `Ctrl+1` à `Ctrl+9`.
- Barre d'adresse : adresse ou recherche, précédent, suivant, recharger, accueil, page d'erreur.
- Favoris et historique, conservés et consultables.
- Page des réglages, zoom, restauration de session, thème sombre, raccourcis clavier.
- Bases de sécurité : isolation, liste d'adresses autorisées.
