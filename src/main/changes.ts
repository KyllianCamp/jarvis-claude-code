import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import { basename, join } from 'path'
import { promisify } from 'util'
import type { FileChange, RepoChanges } from '../shared/types'
import { openComparison, openFolder } from './editor'
import { cleanEnv } from './env'
import { getStore } from './store'
import { touchedBy, type Target } from './touched'
import { eachLimited } from './transcripts'
import { gitRepos, READ_ONLY } from './worktrees'

const run = promisify(execFile)
const MAX_DIFF = 400_000

const git = async (cwd: string, ...args: string[]) =>
  (await run('git', [...READ_ONLY, '-C', cwd, '-c', 'core.quotepath=false', ...args], { maxBuffer: 64 << 20 })).stdout
const line = async (cwd: string, ...args: string[]) => (await git(cwd, ...args)).trim()
const attempt = (p: Promise<string>) => p.catch(() => '')

// Branches affichées en dernier pour chaque discussion : l'interface ne peut désigner que l'une d'elles.
const shown = new Map<string, Map<string, Target>>()

// État des dépôts au moment de la dernière lecture, pour savoir si un fichier a changé depuis.
const seen = new Map<string, string>()

// Un seul appel git par dépôt : commit actuel, fichiers non commités, et leur heure de modification.
async function stateOf(t: Target): Promise<string> {
  const out = await attempt(git(t.path, 'status', '--porcelain=v2', '--branch', '-z', '--no-renames', '--untracked-files=all'))
  const times: string[] = []
  await eachLimited(out.split('\0'), async (l) => {
    // « 1 » : suivi (8 champs avant le chemin), « u » : conflit (10), « ? » : nouveau (1)
    const fields = { '1': 8, u: 10, '?': 1 }[l[0]]
    if (!fields) return
    const file = l.split(' ').slice(fields).join(' ')
    const s = await stat(join(t.path, file)).catch(() => null)
    times.push(`${file}:${s?.mtimeMs ?? ''}:${s?.size ?? ''}`)
  }, 16)
  return [t.id, out, ...times.sort()].join('\n')
}
const stateOfAll = async (targets: Iterable<Target>) => (await Promise.all([...targets].filter((t) => t.live).map(stateOf))).join('\n\n')

// Quelque chose a-t-il changé dans les dépôts affichés depuis leur dernière lecture ?
export async function changesMoved(sessionId: string): Promise<boolean> {
  const targets = shown.get(sessionId)
  return !targets || (await stateOfAll(targets.values())) !== seen.get(sessionId)
}

// `all` : tout le dossier du projet, plutôt que ce que la discussion a modifié.
async function targetsFor(sessionId: string, all: boolean): Promise<Target[]> {
  const { sessions, projects } = getStore()
  const session = sessions.find((s) => s.id === sessionId)
  const project = session && projects.find((p) => p.id === session.projectId)
  if (!session || !project) return []
  if (!all) return touchedBy(session, project)
  const paths = await gitRepos(project.path)
  return Promise.all(
    paths.map(async (path) => ({ id: path, path, name: basename(path), branch: await line(path, 'rev-parse', '--abbrev-ref', 'HEAD'), live: true, at: 0 }))
  )
}

async function checkedTarget(sessionId: string, id: string): Promise<Target> {
  const t = shown.get(sessionId)?.get(id)
  if (!t) throw new Error('Dépôt inconnu pour cette discussion')
  if (t.live && (await line(t.path, 'rev-parse', '--abbrev-ref', 'HEAD')) !== t.branch) throw new Error(`« ${t.name} » a changé de branche : actualisez.`)
  return t
}

// Ce que l'on compare : la branche seule si elle n'est active nulle part, sinon le dossier avec ses fichiers non commités.
const tip = (t: Target) => (t.live ? 'HEAD' : `refs/heads/${t.branch}`)
const compared = (t: Target, from: string) => (t.live ? [from] : [from, tip(t)])

// Adresse web du dépôt d'après celle de « origin » (ssh, https ou git@hôte:chemin), sans identifiants ni port ssh.
export function webUrl(remote: string): string | undefined {
  const scp = /^[^@/\s]+@([^:/\s]+):(?!\/\/)(.+)$/.exec(remote)
  let host: string, path: string
  if (scp) [, host, path] = scp
  else {
    try {
      const u = new URL(remote)
      host = u.protocol.startsWith('http') ? u.host : u.hostname
      path = u.pathname
    } catch {
      return undefined
    }
  }
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/, '')
  return host && path ? `https://${host}/${path}` : undefined
}

// Page de création d'une pull request, préremplie (GitHub, GitLab, et Gitea/Forgejo pour les autres).
export function pullRequestUrl(web: string, base: string, branch: string, title: string, body: string): string {
  const { host } = new URL(web)
  if (/(^|\.)gitlab\./.test(host)) {
    const q = new URLSearchParams({
      'merge_request[source_branch]': branch,
      'merge_request[target_branch]': base,
      'merge_request[title]': title,
      'merge_request[description]': body
    })
    return `${web}/-/merge_requests/new?${q}`
  }
  const ref = (b: string) => b.split('/').map(encodeURIComponent).join('/')
  const q = new URLSearchParams({ [host === 'github.com' ? 'expand' : 'quick_pull']: '1', title, body })
  return `${web}/compare/${ref(base)}...${ref(branch)}?${q}`
}

// Point de départ de la comparaison : le dernier commit commun avec la branche de base.
async function startPoint(t: Target, base: string): Promise<string> {
  const { path } = t
  for (const ref of [`refs/remotes/origin/${base}`, `refs/heads/${base}`]) {
    const commit = await attempt(line(path, 'merge-base', ref, tip(t)))
    if (commit) return commit
  }
  return line(path, 'rev-parse', tip(t))
}

// Départ de la comparaison : le dernier commit pour ce qui n'est pas commité, sinon le point commun avec la base.
const fromFor = (t: Target, base: string, work: boolean) => (work && t.live ? Promise.resolve('HEAD') : startPoint(t, base))

// Heure de la dernière modification ; pour un fichier supprimé, celle de son dossier.
async function changedAt(root: string, file: string): Promise<number | undefined> {
  for (let p = join(root, file); p.length >= root.length; p = join(p, '..')) {
    const s = await stat(p).catch(() => null)
    if (s) return s.mtimeMs
  }
  return undefined
}

async function changesOf(t: Target, chosenBase?: string): Promise<RepoChanges> {
  const { path, branch } = t
  const [remotes, locals, originHead, remote] = await Promise.all([
    attempt(line(path, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin')),
    attempt(line(path, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads')),
    attempt(line(path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')),
    attempt(line(path, 'remote', 'get-url', 'origin'))
  ])
  const lines = (s: string) => s.split('\n').filter((x) => x && x !== 'HEAD')
  const remoteBranches = lines(remotes)
  const bases = remoteBranches.length ? remoteBranches : lines(locals)
  const wanted = chosenBase ?? t.base
  const base =
    wanted === branch ? branch : [wanted, originHead.replace(/^origin\//, ''), 'development', 'main', 'master'].find((b) => b && bases.includes(b)) ?? branch
  const from = await startPoint(t, base)

  const [files, dirty, log] = await Promise.all([
    filesOf(t, from),
    !t.live ? '' : git(path, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'),
    line(path, 'log', '--reverse', '--format=%s', '-n', '50', `${from}..${tip(t)}`)
  ])
  files.sort((a, b) => a.path.localeCompare(b.path))
  return {
    id: t.id,
    path,
    name: t.name,
    live: t.live,
    branch,
    base,
    bases,
    files,
    work: false,
    uncommitted: dirty.split('\0').filter(Boolean).length,
    commits: lines(log),
    web: webUrl(remote)
  }
}

// Fichiers qui diffèrent de `from`, nouveaux fichiers compris.
async function filesOf(t: Target, from: string): Promise<FileChange[]> {
  const { path } = t
  const [numstat, names, untracked] = await Promise.all([
    git(path, 'diff', '--numstat', '--no-renames', '-z', ...compared(t, from)),
    git(path, 'diff', '--name-status', '--no-renames', '-z', ...compared(t, from)),
    t.live ? git(path, 'ls-files', '--others', '--exclude-standard', '-z') : ''
  ])
  const counts = new Map<string, [string, string]>()
  for (const l of numstat.split('\0').filter(Boolean)) {
    const [added, removed, ...file] = l.split('\t')
    counts.set(file.join('\t'), [added, removed])
  }
  const files: FileChange[] = []
  const tokens = names.split('\0')
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const c = counts.get(tokens[i + 1])
    // Fichier réenregistré à l'identique : git le cite, mais sans aucune différence.
    if (!c) continue
    files.push({
      path: tokens[i + 1],
      kind: tokens[i] === 'A' ? 'added' : tokens[i] === 'D' ? 'deleted' : 'modified',
      // « - » : fichier binaire
      added: Number(c[0]) || 0,
      removed: Number(c[1]) || 0
    })
  }
  for (const p of untracked.split('\0').filter(Boolean)) files.push({ path: p, kind: 'untracked', added: 0, removed: 0 })
  return files
}

// Ce qui a changé depuis le dernier commit, du plus récent au plus ancien. Relu souvent : rien de plus que nécessaire.
async function uncommittedOf(t: Target): Promise<RepoChanges> {
  // Une branche ouverte dans aucun dossier n'a rien de non commité.
  const files = t.live ? await filesOf(t, 'HEAD') : []
  await eachLimited(files, async (f) => void (f.changedAt = await changedAt(t.path, f.path)), 16)
  files.sort((a, b) => (b.changedAt ?? 0) - (a.changedAt ?? 0) || a.path.localeCompare(b.path))
  return {
    id: t.id,
    path: t.path,
    name: t.name,
    live: t.live,
    branch: t.branch,
    base: t.base ?? t.branch,
    bases: [],
    files,
    work: true,
    uncommitted: files.length,
    commits: []
  }
}

// `bases` : branche de comparaison choisie, par dépôt.
// `work` : seulement ce qui n'est pas encore commité.
export async function listChanges(sessionId: string, bases: Record<string, string> = {}, all = false, work = false): Promise<RepoChanges[]> {
  const targets = await targetsFor(sessionId, all)
  shown.set(sessionId, new Map(targets.map((t) => [t.id, t])))
  // Relevé avant la lecture : un fichier modifié pendant celle-ci sera vu au passage suivant.
  if (work) seen.set(sessionId, await stateOfAll(targets))
  const found = new Map<string, RepoChanges>()
  await eachLimited(targets, async (t) => void found.set(t.id, await (work ? uncommittedOf(t) : changesOf(t, bases[t.id]))), 8)
  const list = targets.map((t) => found.get(t.id)!)
  // Une branche déjà fusionnée, ou un dépôt sans changement, n'a rien à montrer.
  const filled = list.length > 1 ? list.filter((r) => r.files.length || r.commits.length || (!work && bases[r.id])) : list
  // Ce qui n'est pas commité : le dépôt modifié le plus récemment d'abord.
  if (work) filled.sort((a, b) => (b.files[0]?.changedAt ?? 0) - (a.files[0]?.changedAt ?? 0))
  return filled
}

export async function fileDiff(sessionId: string, id: string, base: string, file: string, work = false): Promise<string> {
  const t = await checkedTarget(sessionId, id)
  const { path } = t
  const opts = ['diff', '--no-ext-diff', '--no-color', '--no-renames']
  const tracked = await attempt(git(path, ...opts, ...compared(t, await fromFor(t, base, work)), '--', `:(literal)${file}`))
  if (tracked || !t.live) return tracked.slice(0, MAX_DIFF)
  const untracked = (await git(path, 'ls-files', '--others', '--exclude-standard', '-z', '--', `:(literal)${file}`)).split('\0')
  if (!untracked.includes(file)) return ''
  // Fichier nouveau : comparé à un fichier vide. git répond par le code 1 quand il y a des différences.
  const out = await git(path, ...opts, '--no-index', '--', '/dev/null', file).catch((e) => String(e.stdout ?? ''))
  return out.slice(0, MAX_DIFF)
}

// Ouvre le dépôt dans VS Code, sur la première ligne modifiée d'un fichier si l'on en donne un.
export async function openInEditor(sessionId: string, id: string, base?: string, file?: string, work = false): Promise<void> {
  const t = await checkedTarget(sessionId, id)
  if (!file || !base) return openFolder(t.path)
  if (t.live && existsSync(join(t.path, file))) {
    const diff = await attempt(git(t.path, 'diff', '--no-ext-diff', '--no-color', '--no-renames', '-U0', await fromFor(t, base, work), '--', `:(literal)${file}`))
    return openFolder(t.path, file, Number(/^@@ [^+]*\+(\d+)/m.exec(diff)?.[1]) || 1)
  }
  // Branche ouverte dans aucun dossier, ou fichier supprimé : on montre la comparaison.
  const from = await startPoint(t, base)
  const version = (ref: string) => attempt(git(t.path, 'show', `${ref}:${file}`))
  await openComparison(
    file,
    { label: base, text: await version(from) },
    { label: t.live ? 'supprimé' : t.branch, text: t.live ? '' : await version(tip(t)) }
  )
}

// Pousse la branche puis renvoie la page de création : la pull request elle-même est validée par l'utilisateur sur le site.
export async function pushForPullRequest(sessionId: string, id: string, base: string, title: string, body: string): Promise<string> {
  const { path, branch } = await checkedTarget(sessionId, id)
  if (branch === 'HEAD') throw new Error("Aucune branche n'est active dans ce dépôt")
  if (branch === base) throw new Error('La branche de départ et la branche de destination sont les mêmes')
  const web = webUrl(await attempt(line(path, 'remote', 'get-url', 'origin')))
  if (!web) throw new Error("Ce dépôt n'a pas d'adresse « origin » reconnue")
  try {
    // Shell de connexion : les hooks du dépôt (pre-push) ont besoin du PATH de l'utilisateur.
    await run(
      process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash'),
      ['-l', '-c', 'exec git -C "$1" push -u origin "$2"', 'jarvis', path, `refs/heads/${branch}:refs/heads/${branch}`],
      { timeout: 10 * 60_000, maxBuffer: 16 << 20, env: cleanEnv({ GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }) }
    )
  } catch (e: any) {
    throw new Error(String(e.stderr || e.message).trim().slice(-1500))
  }
  return pullRequestUrl(web, base, branch, title, body)
}
