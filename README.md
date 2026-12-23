# Jarvis

Application pour macOS et Linux qui permet de mener plusieurs discussions [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) en parallèle, projet par projet, chacune dans son propre terminal.

Jarvis ne remplace pas Claude Code : il le lance pour vous (`claude --resume …`) dans un terminal intégré, et ajoute autour de lui de quoi suivre et organiser votre travail.

## Ce que fait Jarvis

- **Projets et discussions** : un projet est un dossier ; chaque discussion est une conversation Claude Code que l'on peut fermer, rouvrir et reprendre là où elle s'était arrêtée. Les conversations Claude Code existantes peuvent être importées.
- **Activité** : on voit d'un coup d'œil quelle discussion travaille, a répondu ou attend votre accord, avec une notification si vous regardez ailleurs.
- **Worktrees** : une discussion peut travailler dans son propre worktree git (rangé dans `~/.jarvis/worktrees`), pour ne pas mélanger le travail de plusieurs discussions sur un même dépôt.
- **Modifications** : les fichiers modifiés par la discussion, branche par branche, avec les différences, l'ouverture dans VS Code et la préparation d'une pull request (GitHub, GitLab, Gitea/Forgejo). La vue « Non commité » ne montre que ce qui a changé depuis le dernier commit, le plus récent en haut, et se met à jour toute seule.
- **Agents** : quand Claude lance des agents, un onglet par agent montre en direct ce qu'il fait.
- **Recherche** dans toutes les conversations, **plans** et **fichiers d'agents** de Claude Code, **tâches planifiées**, **limites d'utilisation** de votre abonnement.
- **Tickets Jira** : les clés citées dans une discussion deviennent des liens vers les tickets.
- **Liens** : ouverture dans le navigateur de votre choix (celui par défaut, Chrome, et Safari sur Mac ou Firefox sous Linux).
- **Côte à côte** : deux discussions à l'écran, chacune sa moitié.
- **Contexte utilisé** : la part du contexte déjà remplie, le modèle et le coût équivalent de chaque discussion, avec une alerte dans la liste à partir de 70 %.
- **Réouverture** : au démarrage, Jarvis propose de rouvrir les discussions qui étaient ouvertes.
- **Fichiers et images** : glissez-les dans une discussion pour en insérer le chemin.
- **Apparence** : thème clair ou sombre, six couleurs au choix.

## Prérequis

Systèmes pris en charge : **macOS** sur Mac à puce Apple (M1 ou plus récent), et **Linux** (testé sous Debian 12 sur processeur ARM ; la compilation est la même sur x86-64). Windows n'est pas pris en charge ; on peut y utiliser la version Linux dans WSL.

Sur les deux systèmes :

- [Claude Code](https://docs.claude.com/en/docs/claude-code/setup) installé et connecté à votre compte : la commande `claude` doit fonctionner dans un terminal ;
- [Node.js](https://nodejs.org) 22 ou plus récent, et git ;
- facultatif : [VS Code](https://code.visualstudio.com), avec sa commande `code`, pour ouvrir les fichiers modifiés.

Et de quoi compiler le terminal intégré :

- **macOS** : les outils en ligne de commande de Xcode

  ```bash
  xcode-select --install
  ```

- **Linux** (Debian, Ubuntu) : les outils de compilation, et FUSE pour lancer l'AppImage (`libfuse2t64` à partir d'Ubuntu 24.04)

  ```bash
  sudo apt install build-essential python3 libfuse2
  ```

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

3. Compilez l'application pour votre système :

   ```bash
   npm run dist
   ```

4. Installez-la : voir ci-dessous selon votre système.

### Sur macOS

L'application est créée dans `release/mac-arm64/Jarvis.app`. Copiez-la dans le dossier Applications, puis ouvrez-la depuis le Launchpad :

```bash
ditto release/mac-arm64/Jarvis.app /Applications/Jarvis.app
```

L'application est signée localement, sans certificat Apple Developer. Si macOS refuse de l'ouvrir au premier lancement, faites un clic droit sur Jarvis dans le dossier Applications, puis « Ouvrir ».

### Sous Linux

L'application est un fichier unique, `release/Jarvis-x64.AppImage` (ou `Jarvis-arm64.AppImage` sur processeur ARM). Rangez-le où vous voulez, puis lancez-le :

```bash
mkdir -p ~/Applications
cp release/Jarvis-*.AppImage ~/Applications/
~/Applications/Jarvis-*.AppImage
```

Si elle refuse de démarrer avec un message sur le « sandbox » (cas fréquent sous Ubuntu 24.04 et suivants, qui restreignent ce mécanisme), lancez-la avec l'option `--no-sandbox`. L'isolation interne de Chromium est alors désactivée pour Jarvis.

### Mettre à jour

Quittez Jarvis, puis recompilez et réinstallez :

```bash
git pull
npm install
rm -rf release && npm run dist
```

Puis, sur macOS :

```bash
rm -rf /Applications/Jarvis.app && ditto release/mac-arm64/Jarvis.app /Applications/Jarvis.app
```

Sous Linux, remplacez l'AppImage par la nouvelle.

Vos projets et discussions sont conservés : ils ne sont pas dans l'application, mais dans `~/Library/Application Support/multitask` sur macOS et `~/.config/multitask` sous Linux. Ce dossier garde aussi une sauvegarde par jour dans son sous-dossier `sauvegardes`.

## Réglages

Les réglages propres à votre installation sont dans le fichier `.env`, à la racine du projet. Il reste sur votre ordinateur : git ne l'envoie pas. Le modèle `.env.example` décrit chaque réglage :

| Réglage | Rôle |
| --- | --- |
| `JARVIS_JIRA_URL` | Adresse de votre Jira, par exemple `https://votre-site.atlassian.net`. Les clés de ticket (`ABC-123`) deviennent des liens vers ce Jira. Vide : pas de liens. |
| `JARVIS_TICKET_EXAMPLE` | Exemple de clé affiché dans la zone d'ajout de tickets. |
| `JARVIS_APP_ID` | Identifiant de l'application, par exemple `com.votre-nom.jarvis` (utile surtout sur macOS). Choisissez-le une fois pour toutes : le changer fait de Jarvis une nouvelle application pour macOS, qui redemandera par exemple l'autorisation des notifications. |

Après une modification de `.env`, recompilez (`npm run dist`) et réinstallez l'application.

## Premiers pas

1. Ajoutez un projet avec le **+** à côté de « Projets », et choisissez son dossier. Ou, dans les paramètres, « Tout importer » reprend tous les projets et conversations Claude Code existants.
2. Créez une discussion. Le bouton **+ ⑂** la crée dans un worktree séparé.
3. Écrivez à Claude dans le terminal, comme dans Claude Code.

### Raccourcis

Sous Linux, Ctrl seul reste au terminal (Ctrl+C y interrompt Claude, comme dans Claude Code) : les raccourcis de Jarvis passent par Ctrl+Maj.

| macOS | Linux | Action |
| --- | --- | --- |
| ⌘N | Ctrl+Maj+N | Nouvelle discussion |
| ⌘F | Ctrl+Maj+F | Rechercher dans toutes les discussions |
| ⌘G | Ctrl+Maj+G | Chercher dans la discussion affichée |
| ⌘E | Ctrl+Maj+E | Mettre deux discussions côte à côte, ou revenir à une seule |
| ⌘J | Ctrl+Maj+J | Aller à la prochaine discussion qui vous attend |
| ⌃⇥ / ⌃⇧⇥ | Ctrl+Tab / Ctrl+Maj+Tab | Discussion ouverte suivante / précédente |
| ⌘D | Ctrl+Maj+D | Voir les modifications |
| ⌘⇧W | Ctrl+Maj+W | Arrêter la discussion |
| ⌘B | Ctrl+Maj+B | Replier ou déplier la liste des projets |
| ⌘, | Ctrl+, | Paramètres |
| ⌘Q | Ctrl+Q | Quitter |

Dans la zone de saisie, la sélection au clavier fonctionne comme dans un éditeur :

- **macOS** : ⇧ + flèches (⌥ pour avancer par mot, ⌘ jusqu'au bout de la ligne), ⌘A, puis ⌘C, ⌘X ou Effacer ;
- **Linux** : Maj + flèches (Ctrl pour avancer par mot), Maj + Début ou Fin, Ctrl+Maj+A, puis Ctrl+Maj+C, Ctrl+Maj+X ou Effacer. Ctrl+Maj+V colle.

Sur macOS, fermer la fenêtre ne coupe rien : les discussions et les tâches planifiées continuent, et ⌘Q arrête tout. Sous Linux, fermer la fenêtre quitte Jarvis. Dans les deux cas, Jarvis demande confirmation si des discussions sont ouvertes.

## Développement

```bash
npm run dev     # lance l'application avec rechargement à chaud
npm run build   # compile dans out/
npm test        # ouvre l'application compilée avec un faux Claude et joue les scénarios de tests/
npm run dist    # crée l'application pour le système en cours (Jarvis.app ou AppImage)
```

Les tests n'utilisent ni vos données ni votre compte Claude. Ils sont aussi joués sous Linux par GitHub à chaque envoi.

Organisation du code :

- `src/main` : processus principal Electron (terminaux, lecture des conversations Claude Code, git, worktrees, notifications) ;
- `src/preload` : passerelle entre l'interface et le processus principal ;
- `src/renderer` : interface React ;
- `src/shared` : types communs.
