export interface Project {
  id: string
  name: string
  path: string
  autoWorktree?: boolean // chaque nouvelle discussion démarre dans son propre worktree git
}

export interface Worktree {
  path: string // dossier du worktree, cwd de Claude
  branch: string // branche créée pour la discussion
  base: string // branche (ou commit) de départ, référence pour l'avance/retard
  repo?: string // dépôt d'origine, quand le projet est un dossier de plusieurs dépôts
}

export interface WorktreeStatus {
  exists: boolean // false si le dossier a été supprimé
  branch: string // branche actuellement extraite
  changed: number // fichiers modifiés non commités
  ahead: number // commits en avance sur la base
  behind: number // commits en retard sur la base
}

export interface ProjectWorktree {
  path: string
  branch: string
  main: boolean // dépôt principal
  base: string // branche du dépôt principal
  repo?: string // dépôt d'origine, quand le projet en contient plusieurs
  sessionId?: string // discussion Jarvis liée
}

export interface Session {
  id: string // également utilisé comme --session-id côté Claude Code
  projectId: string
  title: string
  autoTitled?: boolean // titre posé automatiquement depuis le contenu ; renommer à la main le désactive
  started: boolean // true une fois lancée => reprise via --resume
  tickets?: string[] // tickets Jira liés (ex. ABC-123) ; absent = clés détectées dans le titre
  jiraKey?: string // ancien format (un seul ticket), lu comme repli
  archived?: boolean // archivée (supprimée par l'utilisateur ou importée de Switchboard comme archivée)
  archivedAt?: number // date d'archivage ; l'entrée est supprimée définitivement 15 jours après
  worktree?: Worktree // discussion isolée dans un worktree git (Claude y est lancé)
  createdAt: number
}

export interface Schedule {
  id: string
  projectId: string
  name: string
  prompt: string
  kind: 'interval' | 'daily'
  everyMinutes: number // si kind = interval
  dailyAt: string // "HH:MM" si kind = daily
  enabled: boolean
  lastRun?: number
  lastOutput?: string
}

// Résultat affiché pendant qu'une tâche tourne.
export const RUNNING = 'En cours…'

export interface Store {
  projects: Project[]
  sessions: Session[]
  schedules: Schedule[]
  settings?: { notifications?: boolean } // absent = activées
}

export interface LimitWindow {
  pct: number // 0-100
  resetsAt: number // epoch en secondes
}

export interface Limits {
  fiveHour: LimitWindow | null
  sevenDay: LimitWindow | null
}

// État transmis par Claude Code pour une discussion.
export interface SessionStatus {
  context: number // part du contexte utilisée, 0-100
  tokens: number // jetons dans le contexte
  size: number // taille du contexte
  model: string
  cost: number // équivalent en dollars au tarif de l'API
}

export interface PlanInfo {
  file: string
  title: string
  mtime: number
}

// Événement d'une discussion, transmis par les hooks de Claude Code.
export interface ClaudeEvent {
  kind: 'prompt' | 'reply' | 'error' | 'permission' // message parti | réponse prête | échec | accord demandé à l'écran
  text?: string // réponse, erreur ou question posée
}

// Ce que fait Claude dans une discussion ouverte.
export type ActivityState = 'idle' | 'working' | 'done' | 'approval' | 'error'
export type Activities = Record<string, { state: ActivityState; unread: boolean }> // par discussion ouverte

// Discussion dont le contenu correspond à la recherche, avec le passage trouvé.
export interface SearchHit {
  id: string
  before: string
  match: string
  after: string
}

// Fichier modifié par rapport à la branche de base.
export interface FileChange {
  path: string // relatif au dépôt
  kind: 'added' | 'modified' | 'deleted' | 'untracked'
  added: number // lignes
  removed: number
  changedAt?: number // dernière modification du fichier sur le disque (ms), pour ce qui n'est pas commité
}

export interface RepoChanges {
  id: string
  path: string
  name: string
  branch: string
  live: boolean // branche active dans `path` ; sinon seuls ses commits sont comparés
  base: string // branche de comparaison
  bases: string[] // branches proposées comme base
  files: FileChange[]
  work: boolean // seulement ce qui n'est pas encore commité, du plus récent au plus ancien
  uncommitted: number
  commits: string[] // titres des commits absents de la base, du plus ancien au plus récent
  web?: string // adresse du dépôt sur la forge
}

// Navigateur où s'ouvrent les liens internet.
export type Browser = 'chrome' | 'safari' | 'firefox'
export type BrowserPref = 'system' | Browser

// Agent lancé par Claude dans une discussion.
export interface Subagent {
  id: string
  title: string
  type: string
  state: 'working' | 'done' | 'stopped'
  started: number
  updated: number
}

export interface SubagentStep {
  kind: 'prompt' | 'message' | 'text' | 'tool' | 'result' | 'report'
  text: string
  id?: string // relie un résultat à son outil
  name?: string
  title?: string
  error?: boolean
}

export interface SubagentPage {
  steps: SubagentStep[]
  next: number // où reprendre la lecture
  restart: boolean // fichier réécrit : ces étapes remplacent les précédentes
}

// Commandes du menu de l'application, exécutées par l'interface.
export type MenuAction = 'new' | 'search' | 'settings' | 'next' | 'previous' | 'waiting' | 'changes' | 'close' | 'nav' | 'find' | 'beside'

export interface AgentFile {
  path: string // chemin absolu
  name: string // nom du fichier
  where: string // emplacement lisible (ex. « .claude/agents »)
  mtime: number
}

export interface AgentGroup {
  id: string
  label: string // « Global » ou nom du projet
  files: AgentFile[]
}
