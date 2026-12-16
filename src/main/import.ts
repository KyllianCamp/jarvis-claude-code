import { access } from 'fs/promises'
import { readdir, readFile, stat } from 'fs/promises'
import { randomUUID } from 'crypto'
import { basename, join } from 'path'
import { execFile } from 'child_process'
import { homedir } from 'os'
import { promisify } from 'util'
import { getStore, saveStore } from './store'
import { encode, projectDir } from './usage'
import type { Session } from '../shared/types'

const run = promisify(execFile)

interface SwitchboardMeta {
  name?: string
  archived: boolean
}

// Noms et état « archivé » définis dans Switchboard (lecture seule de sa base SQLite).
async function switchboardMeta(): Promise<Map<string, SwitchboardMeta>> {
  const out = new Map<string, SwitchboardMeta>()
  try {
    const { stdout } = await run('/usr/bin/sqlite3', [
      '-readonly',
      '-json',
      `${homedir()}/.switchboard/switchboard.db`,
      'select sessionId, name, archived from session_meta'
    ])
    for (const r of JSON.parse(stdout || '[]'))
      out.set(r.sessionId, { name: r.name?.trim() || undefined, archived: !!r.archived })
  } catch {
    /* Switchboard absent ou base verrouillée : on garde les titres des transcripts */
  }
  return out
}

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : '')).join(' ')
  return ''
}

// Titre : renommage manuel > titre généré par Claude > premier message utilisateur.
function titleOf(raw: string): string {
  let custom = '', ai = '', first = ''
  for (const line of raw.split('\n')) {
    if (!line) continue
    let d: any
    try {
      d = JSON.parse(line)
    } catch {
      continue
    }
    if (d.type === 'custom-title' && d.customTitle) custom = d.customTitle
    else if (d.type === 'ai-title' && d.aiTitle) ai = d.aiTitle
    else if (!first && d.type === 'user' && !d.isMeta) {
      const t = textOf(d.message?.content).replace(/<[^>]+>[^<]*<\/[^>]+>/g, '').trim()
      if (t) first = t.slice(0, 80)
    }
  }
  return custom || ai || first || 'Conversation importée'
}

// Ajoute à un projet les conversations Claude Code déjà présentes dans ~/.claude/projects.
export async function importSessions(projectId: string): Promise<number> {
  const project = getStore().projects.find((p) => p.id === projectId)
  if (!project) return 0
  const dir = projectDir(project.path)
  let files: string[]
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl'))
  } catch {
    return 0
  }

  const meta = await switchboardMeta()
  const known = new Set(getStore().sessions.map((s) => s.id))
  const added: Session[] = []
  for (const f of files) {
    const id = f.slice(0, -'.jsonl'.length)
    if (known.has(id)) continue
    const [raw, st] = await Promise.all([readFile(`${dir}/${f}`, 'utf8'), stat(`${dir}/${f}`)])
    if (!raw.includes('"type":"user"')) continue // fichier sans vraie conversation
    const m = meta.get(id)
    added.push({
      id,
      projectId,
      title: m?.name ?? titleOf(raw),
      status: m?.archived ? 'done' : 'todo',
      archived: m?.archived,
      started: true,
      createdAt: st.mtimeMs
    })
  }
  // Les discussions déjà importées reprennent aussi le nom donné dans Switchboard.
  const cur = getStore()
  const renamed = cur.sessions.map((s) => {
    const m = meta.get(s.id)
    return s.projectId === projectId && m ? { ...s, title: m.name ?? s.title, archived: m.archived || s.archived } : s
  })
  saveStore({ ...cur, sessions: [...renamed, ...added] })
  return added.length
}

// Parcourt tout ~/.claude/projects : crée les projets manquants (dossier lu dans le champ cwd des
// transcripts) puis importe leurs conversations.
export async function importAll(): Promise<{ projects: number; sessions: number }> {
  const root = join(homedir(), '.claude', 'projects')
  let dirs: string[]
  try {
    dirs = await readdir(root)
  } catch {
    return { projects: 0, sessions: 0 }
  }

  let projects = 0
  let sessions = 0
  for (const d of dirs) {
    let files: string[]
    try {
      files = (await readdir(join(root, d))).filter((f) => f.endsWith('.jsonl'))
    } catch {
      continue // fichier ou dossier non lisible (ex. memory/)
    }
    let path = ''
    for (const f of files) {
      const m = /"cwd":"([^"]+)"/.exec(await readFile(join(root, d, f), 'utf8'))
      if (m) {
        path = m[1]
        break
      }
    }
    // Le chemin doit se réencoder exactement en nom de dossier et exister encore sur le disque.
    if (!path || encode(path) !== d) continue
    try {
      await access(path)
    } catch {
      continue
    }

    let project = getStore().projects.find((p) => p.path === path)
    if (!project) {
      project = { id: randomUUID(), name: basename(path), path }
      const cur = getStore()
      saveStore({ ...cur, projects: [...cur.projects, project] })
      projects++
    }
    sessions += await importSessions(project.id)
  }
  return { projects, sessions }
}
