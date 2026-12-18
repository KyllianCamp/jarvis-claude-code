# Jarvis

Application macOS pour mener plusieurs discussions [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) en parallèle, projet par projet, chacune dans son propre terminal.

Jarvis ne remplace pas Claude Code : il le lance pour vous (`claude --resume …`) dans un terminal intégré, et ajoute autour de lui de quoi suivre et organiser votre travail.

## Ce que fait Jarvis

- **Projets et discussions** : un projet est un dossier ; chaque discussion est une conversation Claude Code que l'on peut fermer, rouvrir et reprendre là où elle s'était arrêtée. Les conversations Claude Code existantes peuvent être importées.
- **Activité** : on voit d'un coup d'œil quelle discussion travaille, a répondu ou attend votre accord, avec une notification macOS si vous regardez ailleurs.
- **Worktrees** : une discussion peut travailler dans son propre worktree git (rangé dans `~/.jarvis/worktrees`), pour ne pas mélanger le travail de plusieurs discussions sur un même dépôt.
- **Modifications** : les fichiers modifiés par la discussion, branche par branche, avec les différences, l'ouverture dans VS Code et la préparation d'une pull request (GitHub, GitLab, Gitea/Forgejo).
- **Agents** : quand Claude lance des agents, un onglet par agent montre en direct ce qu'il fait.
- **Recherche** dans toutes les conversations, **plans** et **fichiers d'agents** de Claude Code, **tâches planifiées**, **limites d'utilisation** de votre abonnement.
- **Tickets Jira** : les clés citées dans une discussion deviennent des liens vers les tickets.
- **Liens** : ouverture dans le navigateur de votre choix (Chrome, Safari ou celui par défaut).
- **Apparence** : thème clair ou sombre, six couleurs au choix.

## Prérequis

- Un Mac avec puce Apple (M1 ou plus récent).
- [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) installé et connecté à votre compte : la commande `claude` doit fonctionner dans le Terminal.
- [Node.js](https://nodejs.org) 22 ou plus récent.
- Les outils en ligne de commande de Xcode, pour compiler le terminal intégré :

  ```bash
  xcode-select --install
  ```

- Facultatif : [VS Code](https://code.visualstudio.com), pour ouvrir les fichiers modifiés.

## Installation

1. Récupérez le projet et installez ses dépendances :

   ```bash
   git clone https://github.com/KyllianCamp/jarvis-claude-code.git jarvis
   cd jarvis
   npm install
   ```

2. Créez votre fichier de réglages à partir du modèle, puis remplissez-le (voir [Réglages](#réglages)) :

   ```bash
   cp .env.example .env
   ```

3. Compilez l'application :

   ```bash
   npm run dist
   ```

   L'application est créée dans `release/mac-arm64/Jarvis.app`.

4. Copiez-la dans le dossier Applications :

   ```bash
   ditto release/mac-arm64/Jarvis.app /Applications/Jarvis.app
   ```

5. Ouvrez Jarvis depuis le Launchpad ou le dossier Applications.

L'application est signée localement, sans certificat Apple Developer. Si macOS refuse de l'ouvrir au premier lancement, faites un clic droit sur Jarvis dans le dossier Applications, puis « Ouvrir ».

### Mettre à jour

Quittez Jarvis (⌘Q), puis :

```bash
git pull
npm install
rm -rf release/mac-arm64 && npm run dist
rm -rf /Applications/Jarvis.app && ditto release/mac-arm64/Jarvis.app /Applications/Jarvis.app
```

Vos projets et discussions sont conservés : ils ne sont pas dans l'application mais dans `~/Library/Application Support/multitask`, qui garde aussi une sauvegarde par jour dans son sous-dossier `sauvegardes`.

## Réglages

Les réglages propres à votre installation sont dans le fichier `.env`, à la racine du projet. Il reste sur votre Mac : git ne l'envoie pas. Le modèle `.env.example` décrit chaque réglage :

| Réglage | Rôle |
| --- | --- |
| `JARVIS_JIRA_URL` | Adresse de votre Jira, par exemple `https://votre-site.atlassian.net`. Les clés de ticket (`ABC-123`) deviennent des liens vers ce Jira. Vide : pas de liens. |
| `JARVIS_TICKET_EXAMPLE` | Exemple de clé affiché dans la zone d'ajout de tickets. |
| `JARVIS_APP_ID` | Identifiant de l'application pour macOS, par exemple `com.votre-nom.jarvis`. Choisissez-le une fois pour toutes : le changer fait de Jarvis une nouvelle application pour macOS, qui redemandera par exemple l'autorisation des notifications. |

Après une modification de `.env`, recompilez (`npm run dist`) et réinstallez l'application.

## Premiers pas

1. Ajoutez un projet avec le **+** à côté de « Projets », et choisissez son dossier. Ou, dans les paramètres (⌘,), « Tout importer » reprend tous les projets et conversations Claude Code existants.
2. Créez une discussion (⌘N). Le bouton **+ ⑂** la crée dans un worktree séparé.
3. Écrivez à Claude dans le terminal, comme dans Claude Code.

### Raccourcis

| Raccourci | Action |
| --- | --- |
| ⌘N | Nouvelle discussion |
| ⌘F | Rechercher dans toutes les discussions |
| ⌘J | Aller à la prochaine discussion qui vous attend |
| ⌃⇥ / ⌃⇧⇥ | Discussion ouverte suivante / précédente |
| ⌘D | Voir les modifications |
| ⌘⇧W | Arrêter la discussion |
| ⌘B | Replier ou déplier la liste des projets |
| ⌘, | Paramètres |

Dans la zone de saisie, la sélection au clavier fonctionne comme dans un éditeur : ⇧ + flèches, ⌘A, puis ⌘C, ⌘X ou Effacer.

Fermer la fenêtre ne coupe rien : les discussions et les tâches planifiées continuent. ⌘Q arrête tout, après confirmation si des discussions sont ouvertes.

## Développement

```bash
npm run dev     # lance l'application avec rechargement à chaud
npm run build   # compile dans out/
npm run dist    # crée release/mac-arm64/Jarvis.app
```

Organisation du code :

- `src/main` : processus principal Electron (terminaux, lecture des conversations Claude Code, git, worktrees, notifications) ;
- `src/preload` : passerelle entre l'interface et le processus principal ;
- `src/renderer` : interface React ;
- `src/shared` : types communs.
