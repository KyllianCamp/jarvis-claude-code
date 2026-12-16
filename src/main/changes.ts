import { execFile } from 'child_process'
import { existsSync } from 'fs'
import { basename } from 'path'
import { promisify } from 'util'
import type { FileChange, RepoChanges } from '../shared/types'
import { cleanEnv } from './env'
import { getStore } from './store'
import { sessionCwd } from './usage'
import { gitRepos } from './worktrees'

const run = promisify(execFile)
const MAX_DIFF = 400_000

const git = async (cwd: string, ...args: string[]) =>
  (await run('git', ['-C', cwd, '-c', 'core.quotepath=false', ...args], { maxBuffer: 64 << 20 })).stdout
const line = async (cwd: string, ...args: string[]) => (await git(cwd, ...args)).trim()
const attempt = (p: Promise<string>) => p.catch(() => '')

// Dépôts concernés par une discussion : son worktree, sinon le projet, sinon les dépôts que contient son dossier.
async function reposOf(sessionId: string): Promise<{ paths: string[]; wtBase?: string; wtRepo?: string }> {
  const { sessions, projects } = getStore()
  const session = sessions.find((s) => s.id === sessionId)
  const project = session && projects.find((p) => p.id === session.projectId)
  if (!session || !project) return { paths: [] }
  const cwd = sessionCwd(session, project)
  if (session.worktree) return existsSync(cwd) ? { paths: [cwd], wtBase: session.worktree.base, wtRepo: session.worktree.repo ?? project.path } : { paths: [] }
  return { paths: await gitRepos(cwd) }
}

// Seuls les dépôts de la discussion sont acceptés : le chemin vient de l'interface.
async function checkedRepo(sessionId: string, path: string) {
  const r = await reposOf(sessionId)
  if (!r.paths.includes(path)) throw new Error('Dépôt inconnu pour cette discussion')
  return r
}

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
async function startPoint(path: string, base: string): Promise<string> {
  for (const ref of [`refs/remotes/origin/${base}`, `refs/heads/${base}`]) {
    const commit = await attempt(line(path, 'merge-base', ref, 'HEAD'))
    if (commit) return commit
  }
  return line(path, 'rev-parse', 'HEAD')
}

async function changesOf(path: string, name: string, wantedBase?: string): Promise<RepoChanges> {
  const [branch, remotes, locals, originHead, remote] = await Promise.all([
    line(path, 'rev-parse', '--abbrev-ref', 'HEAD'),
    attempt(line(path, 'for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin')),
    attempt(line(path, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads')),
    attempt(line(path, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')),
    attempt(line(path, 'remote', 'get-url', 'origin'))
  ])
  const lines = (s: string) => s.split('\n').filter((x) => x && x !== 'HEAD')
  const remoteBranches = lines(remotes)
  const bases = remoteBranches.length ? remoteBranches : lines(locals)
  const base =
    [wantedBase, originHead.replace(/^origin\//, ''), 'development', 'main', 'master'].find((b) => b && bases.includes(b)) ?? branch
  const from = await startPoint(path, base)

  const [stat, names, untracked, dirty, log] = await Promise.all([
    git(path, 'diff', '--numstat', '--no-renames', '-z', from),
    git(path, 'diff', '--name-status', '--no-renames', '-z', from),
    git(path, 'ls-files', '--others', '--exclude-standard', '-z'),
    git(path, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'),
    line(path, 'log', '--reverse', '--format=%s', '-n', '50', `${from}..HEAD`)
  ])
  const counts = new Map<string, [string, string]>()
  for (const l of stat.split('\0').filter(Boolean)) {
    const [added, removed, ...file] = l.split('\t')
    counts.set(file.join('\t'), [added, removed])
  }
  const files: FileChange[] = []
  const tokens = names.split('\0')
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const c = counts.get(tokens[i + 1])
    files.push({
      path: tokens[i + 1],
      kind: tokens[i] === 'A' ? 'added' : tokens[i] === 'D' ? 'deleted' : 'modified',
      // « - » : fichier binaire
      added: Number(c?.[0]) || 0,
      removed: Number(c?.[1]) || 0
    })
  }
  for (const p of untracked.split('\0').filter(Boolean)) files.push({ path: p, kind: 'untracked', added: 0, removed: 0 })
  files.sort((a, b) => a.path.localeCompare(b.path))
  return {
    path,
    name,
    branch,
    base,
    bases,
    files,
    uncommitted: dirty.split('\0').filter(Boolean).length,
    commits: lines(log),
    web: webUrl(remote)
  }
}

// `bases` : branche de comparaison choisie, par dépôt.
export async function listChanges(sessionId: string, bases: Record<string, string> = {}): Promise<RepoChanges[]> {
  const { paths, wtBase, wtRepo } = await reposOf(sessionId)
  const all = await Promise.all(paths.map((p) => changesOf(p, basename(wtRepo ?? p), bases[p] ?? wtBase)))
  // Un dossier de plusieurs dépôts n'affiche que ceux qui ont changé.
  return all.length > 1 ? all.filter((r) => r.files.length || r.commits.length || bases[r.path]) : all
}

export async function fileDiff(sessionId: string, path: string, base: string, file: string): Promise<string> {
  await checkedRepo(sessionId, path)
  const opts = ['diff', '--no-ext-diff', '--no-color', '--no-renames']
  const tracked = await attempt(git(path, ...opts, await startPoint(path, base), '--', `:(literal)${file}`))
  if (tracked) return tracked.slice(0, MAX_DIFF)
  const untracked = (await git(path, 'ls-files', '--others', '--exclude-standard', '-z', '--', `:(literal)${file}`)).split('\0')
  if (!untracked.includes(file)) return ''
  // Fichier nouveau : comparé à un fichier vide. git répond par le code 1 quand il y a des différences.
  const out = await git(path, ...opts, '--no-index', '--', '/dev/null', file).catch((e) => String(e.stdout ?? ''))
  return out.slice(0, MAX_DIFF)
}

// Pousse la branche puis renvoie la page de création : la pull request elle-même est validée par l'utilisateur sur le site.
export async function pushForPullRequest(sessionId: string, path: string, base: string, title: string, body: string): Promise<string> {
  await checkedRepo(sessionId, path)
  const branch = await line(path, 'rev-parse', '--abbrev-ref', 'HEAD')
  if (branch === 'HEAD') throw new Error("Aucune branche n'est active dans ce dépôt")
  if (branch === base) throw new Error('La branche de départ et la branche de destination sont les mêmes')
  const web = webUrl(await attempt(line(path, 'remote', 'get-url', 'origin')))
  if (!web) throw new Error("Ce dépôt n'a pas d'adresse « origin » reconnue")
  try {
    // Shell de connexion : les hooks du dépôt (pre-push) ont besoin du PATH de l'utilisateur.
    await run(
      process.env.SHELL || '/bin/zsh',
      ['-l', '-c', 'exec git -C "$1" push -u origin "HEAD:refs/heads/$2"', 'jarvis', path, branch],
      { timeout: 10 * 60_000, maxBuffer: 16 << 20, env: cleanEnv({ GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' }) }
    )
  } catch (e: any) {
    throw new Error(String(e.stderr || e.message).trim().slice(-1500))
  }
  return pullRequestUrl(web, base, branch, title, body)
}
