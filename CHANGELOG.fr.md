# Journal des modifications

Version française de [CHANGELOG.md](CHANGELOG.md) : même structure, même contenu. Elle sert de texte français aux versions publiées sur GitHub (section « Français »). Les versions antérieures à la 1.18.0 ne sont pas traduites ici.

## [Unreleased]

### Ajouté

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
