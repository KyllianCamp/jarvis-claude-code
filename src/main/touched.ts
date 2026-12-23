import { execFile } from 'child_process'
import { existsSync, realpathSync } from 'fs'
import { readdir, readFile, stat } from 'fs/promises'
import { homedir } from 'os'
import { basename, dirname, join } from 'path'
import { promisify } from 'util'
import type { Project, Session } from '../shared/types'
import { eachLimited, readTranscript, type ToolCall } from './transcripts'
import { sessionTranscript } from './usage'
import { gitRepos, READ_ONLY } from './worktrees'

// Branches et dossiers modifiés par une discussion. Claude Code ne note que la branche du dossier où il a démarré,
// et les dépôts changent de branche d'une discussion à l'autre : on rapproche donc l'heure des commandes de la
// discussion de celle des commits (journal de chaque branche) et des fichiers non commités.

export interface Target {
  id: string
  path: string // dossier où lancer git
  name: string // nom du dépôt
  branch: string // « HEAD » : aucune branche active
  live: boolean // la branche est active dans `path` : ses fichiers non commités comptent
  base?: string // branche de comparaison la plus probable
  at: number // dernière modification par la discussion
}

const run = promisify(execFile)
const git = async (cwd: string, ...args: string[]) =>
  (await run('git', [...READ_ONLY, '-C', cwd, '-c', 'core.quotepath=false', ...args], { maxBuffer: 64 << 20 }).catch(() => ({ stdout: '' }))).stdout

const ABSOLUTE = /(?:~|\/Users|\/home|\/private|\/tmp|\/Volumes|\/opt)\/[^\s"'`;|&<>()$:]+/g
const BACKGROUND = 600 // une commande lancée en arrière-plan continue après sa réponse

async function callsOf(session: Session, project: Project): Promise<ToolCall[]> {
  const main = sessionTranscript(session, project)
  const agents = join(main.replace(/\.jsonl$/, ''), 'subagents')
  const files = [main, ...(await readdir(agents).catch(() => [])).filter((f) => f.endsWith('.jsonl')).map((f) => join(agents, f))]
  const calls: ToolCall[] = []
  await eachLimited(files, async (f) => {
    const t = await readTranscript(f).catch(() => null)
    // Une commande encore en cours n'a pas de fin.
    for (const c of t?.calls ?? []) calls.push(c)
  })
  return calls
}

// Dossier git commun de chaque dépôt : il ne change pas, inutile de le redemander à git à chaque lecture.
const commonDirs = new Map<string, string>()

// Dépôts (dossier git commun) du projet et des chemins cités par la discussion.
async function repositories(project: Project, calls: ToolCall[]): Promise<Map<string, string>> {
  const roots = new Map<string, string | null>()
  const rootOf = (dir: string): string | null => {
    if (!dir.startsWith('/') || dir === '/') return null
    const known = roots.get(dir)
    if (known !== undefined) return known
    const root = existsSync(join(dir, '.git')) ? dir : rootOf(dirname(dir))
    roots.set(dir, root)
    return root
  }
  const found = new Set(await gitRepos(project.path))
  for (const c of calls) {
    for (const p of [c.cwd, ...(c.text.match(ABSOLUTE) ?? [])]) {
      const root = rootOf(p.replace(/^~/, homedir()))
      if (root) found.add(root)
    }
  }
  const commons = new Map<string, string>()
  await eachLimited([...found], async (root) => {
    const common = commonDirs.get(root) ?? (await git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir')).trim()
    if (common) commonDirs.set(root, common)
    if (common && !commons.has(common)) commons.set(common, root)
  }, 8)
  return commons
}

async function journals(common: string): Promise<{ branch: string; entries: { at: number; msg: string }[] }[]> {
  const root = join(common, 'logs', 'refs', 'heads')
  const files = await readdir(root, { recursive: true, withFileTypes: true }).catch(() => [])
  return Promise.all(
    files.filter((f) => f.isFile()).map(async (f) => {
      const file = join(f.parentPath, f.name)
      const text = await readFile(file, 'utf8').catch(() => '')
      const entries = text.split('\n').filter(Boolean).map((l) => {
        const tab = l.indexOf('\t')
        const at = /> (\d+) [+-]\d{4}$/.exec(tab === -1 ? l : l.slice(0, tab))?.[1]
        return { at: Number(at) || 0, msg: tab === -1 ? '' : l.slice(tab + 1) }
      })
      return { branch: file.slice(root.length + 1), entries }
    })
  )
}

// Entrées du journal qui apportent du contenu, à la différence d'une création, d'un « pull » ou d'un déplacement.
const isWork = (msg: string) => /^(commit|cherry-pick|revert|rebase|am\b|merge )/.test(msg) && !/: Fast-forward$/.test(msg)

async function targetsOf(common: string, root: string, calls: ToolCall[]): Promise<Target[]> {
  const trees: { path: string; branch: string }[] = []
  for (const l of (await git(root, 'worktree', 'list', '--porcelain')).split('\n')) {
    if (l.startsWith('worktree ')) trees.push({ path: l.slice(9), branch: 'HEAD' })
    else if (l.startsWith('branch refs/heads/')) trees[trees.length - 1].branch = l.slice(18)
  }
  if (!trees.length) return []
  const name = basename(common) === '.git' ? basename(dirname(common)) : basename(common).replace(/\.git$/, '')
  const names = [...new Set([name, ...trees.map((t) => basename(t.path))])]
  // Plusieurs discussions travaillent en même temps : la commande doit aussi concerner ce dépôt.
  const about = calls.filter((c) => c.gone || names.some((n) => c.text.includes(n) || `${c.cwd}/`.includes(`/${n}/`)))
  const within = (list: ToolCall[], at: number) => list.some((c) => at >= c.start - 1 && at <= (c.end ?? Infinity) + 1 + (c.background ? BACKGROUND : 0))

  const worked = new Map<string, number>() // branche → dernier apport de la discussion
  const started = new Set<string>() // branches créées par la discussion
  const origins = new Map<string, string>() // branche → celle dont elle est partie
  for (const { branch, entries } of await journals(common)) {
    const from = /^branch: Created from (?:refs\/remotes\/|refs\/heads\/)?(?:origin\/)?(\S+)/.exec(entries[0]?.msg ?? '')?.[1]
    if (from && from !== 'HEAD' && from !== branch) origins.set(branch, from)
    const named = calls.filter((c) => c.text.includes(branch))
    const mine = entries.filter((e) => within(about, e.at) || within(named, e.at))
    const work = mine.filter((e) => isWork(e.msg))
    if (work.length) worked.set(branch, work[work.length - 1].at)
    if (mine.some((e) => e.msg.startsWith('branch: Created'))) started.add(branch)
  }

  const out: Target[] = []
  for (const t of trees) {
    if (!existsSync(t.path)) continue
    const dirty = (await git(t.path, 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all')).split('\0').filter(Boolean)
    let at = worked.get(t.branch) ?? 0
    for (const l of dirty) {
      const m = (await stat(join(t.path, l.slice(3))).catch(() => null))?.mtimeMs
      if (m && within(about, m / 1000)) at = Math.max(at, m / 1000)
    }
    if (!at) continue
    // Sur la branche d'un autre travail, seuls les fichiers non commités et les commits non poussés sont montrés.
    const own = worked.has(t.branch) || started.has(t.branch)
    out.push({ id: t.path, path: t.path, name, branch: t.branch, live: true, base: own ? origins.get(t.branch) : t.branch, at })
  }
  for (const [branch, at] of worked) {
    if (trees.some((t) => t.branch === branch && existsSync(t.path))) continue
    out.push({ id: `${common}#${branch}`, path: root, name, branch, live: false, base: origins.get(branch), at })
  }
  return out
}

export async function touchedBy(session: Session, project: Project): Promise<Target[]> {
  const calls = await callsOf(session, project)
  const out: Target[] = []
  if (calls.length) {
    await eachLimited([...(await repositories(project, calls))], async ([common, root]) => {
      out.push(...(await targetsOf(common, root, calls)))
    }, 6)
  }
  // Le worktree attribué à la discussion est toujours là, même sans modification.
  const wt = session.worktree
  if (wt && existsSync(wt.path)) {
    const real = realpathSync(wt.path)
    const i = out.findIndex((t) => t.live && realpathSync(t.path) === real)
    const at = i === -1 ? Date.now() / 1000 : out[i].at
    if (i !== -1) out.splice(i, 1)
    const branch = (await git(wt.path, 'rev-parse', '--abbrev-ref', 'HEAD')).trim() || wt.branch
    out.push({ id: wt.path, path: wt.path, name: basename(wt.repo ?? project.path), branch, live: true, base: wt.base, at })
  }
  return out.sort((a, b) => b.at - a.at)
}
