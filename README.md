# Sélection multiple

Module Obsidian qui ajoute un mode de sélection multiple à l'explorateur de fichiers, sur mobile comme sur ordinateur.

## Utilisation

- **Entrer** : appui long sur un fichier ou un dossier (mobile) ou clic droit (ordinateur), puis « Sélectionner ». L'élément touché est déjà sélectionné. Aussi par la commande « Sélection multiple : Activer la sélection dans l'explorateur ». Sur ordinateur, après une sélection native (Cmd ou Maj + clic), le menu propose « Sélection multiple… ».
- **Sélectionner** : toucher une note, un fichier ou un dossier l'entoure d'un contour de couleur, sans l'ouvrir. La petite flèche d'un dossier l'ouvre ou le ferme comme d'habitude, pour aller choisir des éléments à l'intérieur. Un dossier sélectionné inclut tout son contenu (fond teinté, sans contour). Sur ordinateur : Maj + clic sélectionne une plage, Espace sélectionne l'élément qui a le focus.
- **Glisser-déposer** (ordinateur) : glisser un élément entouré emporte toute la sélection dans le dossier où on la dépose. C'est le glisser-déposer d'Obsidian : les liens sont mis à jour et un élément du même nom n'est jamais écrasé (le nouveau reçoit un numéro).
- **Supprimer** (ordinateur) : la touche Supprimer met la sélection à la corbeille, comme le bouton. Si le curseur est dans une page, elle efface du texte.
- **Agir** : la barre en bas de l'explorateur affiche le nombre d'éléments et leur nature, et donne Déplacer, Tag, Supprimer et Plus. Un appui long ou un clic droit sur un élément ouvre aussi toutes les actions.
- **Sortir** : « Annuler » ou Échap.

## Actions

| Action | Porte sur | Détail |
|---|---|---|
| Déplacer vers… | tout | Choix d'un dossier avec recherche, ou création d'un nouveau dossier. Les liens sont mis à jour par Obsidian. Un élément du même nom à l'arrivée n'est pas écrasé. |
| Mettre à la corbeille | tout | Confirmation (sauf si la confirmation de suppression est désactivée dans Obsidian). Suit le réglage de corbeille d'Obsidian ; s'il supprime définitivement, la fenêtre le dit et demande toujours confirmation. Les fichiers Google (.gdoc, .gsheet, .gslides, .gform, .gdraw) vont dans la corbeille de Google Drive (récupérables 30 jours), toujours après confirmation. |
| Ajouter un tag / Retirer un tag | notes, y compris celles des dossiers sélectionnés | Dans la propriété `tags`, avec suggestions. Les notes déjà à jour ne sont pas réécrites. Les #tags écrits dans le texte ne sont pas retirés. |
| Définir une propriété | notes, y compris celles des dossiers sélectionnés | Nom suggéré parmi les propriétés du coffre, valeur convertie selon le type (nombre, case à cocher, liste…). Une liste s'ajoute aux valeurs existantes. « Retirer la propriété » la supprime. |
| Dupliquer | fichiers | « Note 1.md », « Note 2.md »… comme Obsidian. Les fichiers Google ne sont pas dupliqués (cela se fait dans Google Drive). |
| Fusionner les notes | 2 notes ou plus | Choix de la note principale. Le texte des autres y est ajouté sous un titre à leur nom, les propriétés sont réunies (listes additionnées, en cas de conflit la note principale gagne), les liens vers elles pointent vers la note principale (vers leur titre, en gardant le texte affiché), puis elles vont à la corbeille. |
| Copier les liens | fichiers | Liste Markdown de liens, au format de lien réglé dans Obsidian. |
| Ouvrir dans des onglets | fichiers | 20 au plus. |
| Tout sélectionner dans « dossier » / Tout désélectionner | — | Le dossier est celui du dernier élément touché. |

Après Déplacer, un glisser-déposer, Supprimer et Fusionner, le mode se ferme. Après les autres actions, la sélection reste pour enchaîner.

## Accessibilité

Cibles de 44 px sur mobile (lignes, boutons), éléments annoncés comme sélectionnés ou non, compteur annoncé par les lecteurs d'écran, focus visible, champs reliés à leur aide et à leurs erreurs, focus sur « Annuler » dans les confirmations destructives, prise en charge du mode contraste élevé.

## Installation

Copier `plugin/manifest.json`, `plugin/main.js` et `plugin/styles.css` dans `<coffre>/.obsidian/plugins/selection-multiple/`, puis activer « Sélection multiple » dans Réglages, Modules complémentaires.

## Tests

`npm test` (Node 20 ou plus, aucune dépendance).
