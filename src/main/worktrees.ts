import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { readdir } from 'fs/promises'
import { homedir } from 'os'
import { basename, join } from 'path'
import { promisify } from 'util'
import { getStore } from './store'
import type { ProjectWorktree, Worktree, WorktreeStatus } from '../shared/types'

const run = promisify(execFile)
// Lecture seule : sans ces options, git réécrit l'index au passage et peut faire échouer un commit lancé au même moment.
export const READ_ONLY = ['--no-optional-locks', '-c', 'diff.autoRefreshIndex=false']
const git = async (cwd: string, ...args: string[]) => (await run('git', [...READ_ONLY, '-C', cwd, ...args], { maxBuffer: 8 << 20 })).stdout.trim()

// Les worktrees créés par Jarvis vivent hors du dépôt (rien à ignorer dans git, pas de surprise pour les outils du projet).
export const WORKTREES_ROOT = join(homedir(), '.jarvis', 'worktrees')

export async function isGitRepo(path: string): Promise<boolean> {
  try {
    return (await git(path, 'rev-parse', '--is-inside-work-tree')) === 'true'
  } catch {
    return false
  }
}

// Dépôts d'un dossier : lui-même, ou ceux qu'il contient directement (ex. un dossier de microservices).
export async function gitRepos(path: string): Promise<string[]> {
  if (await isGitRepo(path)) return [path]
  const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((e) => e.isDirectory() && existsSync(join(path, e.name, '.git')))
    .map((e) => join(path, e.name))
    .sort()
}

export const projectRepos = async (projectId: string): Promise<string[]> => {
  const project = getStore().projects.find((p) => p.id === projectId)
  return project ? gitRepos(project.path) : []
}

// Crée un worktree sur une nouvelle branche `jarvis/<id court>`, partant de la branche courante du dépôt.
// `repo` : dépôt choisi, quand le projet en contient plusieurs.
export async function createWorktree(projectId: string, sessionId: string, repo?: string): Promise<Worktree> {
  const project = getStore().projects.find((p) => p.id === projectId)
  if (!project) throw new Error('Projet introuvable')
  const repos = await gitRepos(project.path)
  const root = repo ?? project.path
  if (!repos.includes(root)) throw new Error(`« ${basename(root)} » n'est pas un dépôt git`)

  const short = sessionId.slice(0, 8)
  const branch = `jarvis/${short}`
  const path = join(WORKTREES_ROOT, `${basename(root)}-${projectId.slice(0, 6)}`, short)
  let base = await git(root, 'rev-parse', '--abbrev-ref', 'HEAD')
  if (base === 'HEAD') base = await git(root, 'rev-parse', 'HEAD') // HEAD détachée : on part du commit
  await git(root, 'worktree', 'add', '-b', branch, path, base)
  return { path, branch, base, ...(root !== project.path && { repo: root }) }
}

// Recrée le dossier d'un worktree supprimé à partir de sa branche (ou de sa base si la branche a disparu),
// pour pouvoir reprendre la discussion : Claude retrouve son transcript d'après ce dossier.
export async function ensureWorktree(projectPath: string, wt: Worktree): Promise<void> {
  if (existsSync(wt.path)) return
  const repo = wt.repo ?? projectPath
  await git(repo, 'worktree', 'prune').catch(() => undefined)
  const hasBranch = await git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${wt.branch}`).then(
    () => true,
    () => false
  )
  if (hasBranch) await git(repo, 'worktree', 'add', wt.path, wt.branch)
  else await git(repo, 'worktree', 'add', '-b', wt.branch, wt.path, wt.base)
}

// État d'un worktree : branche réelle (Claude a pu en changer), fichiers modifiés, avance/retard sur la base.
async function statusOf(wt: Worktree): Promise<WorktreeStatus> {
  if (!existsSync(wt.path)) return { exists: false, branch: wt.branch, changed: 0, ahead: 0, behind: 0 }
  try {
    const [branch, porcelain] = await Promise.all([git(wt.path, 'rev-parse', '--abbrev-ref', 'HEAD'), git(wt.path, 'status', '--porcelain')])
    let ahead = 0, behind = 0
    try {
      const [b, a] = (await git(wt.path, 'rev-list', '--left-right', '--count', `${wt.base}...HEAD`)).split(/\s+/).map(Number)
      ahead = a || 0
      behind = b || 0
    } catch {
      /* base supprimée ou renommée */
    }
    return { exists: true, branch, changed: porcelain ? porcelain.split('\n').length : 0, ahead, behind }
  } catch {
    return { exists: false, branch: wt.branch, changed: 0, ahead: 0, behind: 0 }
  }
}

export async function worktreeStatuses(ids: string[]): Promise<Record<string, WorktreeStatus>> {
  const { sessions } = getStore()
  const out: Record<string, WorktreeStatus> = {}
  await Promise.all(
    ids.map(async (id) => {
      const wt = sessions.find((s) => s.id === id)?.worktree
      if (wt) out[id] = await statusOf(wt)
    })
  )
  return out
}

// Supprime le worktree d'une discussion. Sans `force`, git refuse s'il reste des modifications non commitées.
// La branche est conservée (les commits restent accessibles depuis le dépôt principal).
export async function removeWorktree(sessionId: string, force: boolean): Promise<void> {
  const store = getStore()
  const session = store.sessions.find((s) => s.id === sessionId)
  const project = session && store.projects.find((p) => p.id === session.projectId)
  if (!session?.worktree || !project) return
  const repo = session.worktree.repo ?? project.path
  if (!existsSync(session.worktree.path)) {
    await git(repo, 'worktree', 'prune').catch(() => undefined)
    return
  }
  await git(repo, 'worktree', 'remove', ...(force ? ['--force'] : []), session.worktree.path)
}

// Tous les worktrees git d'un projet, y compris ceux créés hors de Jarvis (ex. `claude --worktree`).
export async function listProjectWorktrees(projectId: string): Promise<ProjectWorktree[]> {
  const { projects, sessions } = getStore()
  const project = projects.find((p) => p.id === projectId)
  if (!project) return []
  const lists = await Promise.all(
    (await gitRepos(project.path)).map(async (repo) => {
      const raw = await git(repo, 'worktree', 'list', '--porcelain').catch(() => '')
      const list: ProjectWorktree[] = []
      for (const block of raw.split('\n\n')) {
        const path = /^worktree (.+)$/m.exec(block)?.[1]
        if (!path) continue
        const branch = /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] ?? '(détachée)'
        list.push({
          path,
          branch,
          main: list.length === 0,
          base: list[0]?.branch ?? branch,
          sessionId: sessions.find((s) => s.worktree?.path === path)?.id,
          ...(repo !== project.path && { repo })
        })
      }
      return list
    })
  )
  return lists.flat()
}
