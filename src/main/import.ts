import { access, open, readdir, stat } from 'fs/promises'
import { randomUUID } from 'crypto'
import { basename, join } from 'path'
import { execFile } from 'child_process'
import { homedir } from 'os'
import { promisify } from 'util'
import { getStore, saveStore } from './store'
import { eachLimited, forgetTranscript, readTranscript } from './transcripts'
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

// Ajoute à un projet les conversations Claude Code déjà présentes dans ~/.claude/projects.
async function importSessions(projectId: string): Promise<number> {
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
  await eachLimited(files, async (f) => {
    const id = f.slice(0, -'.jsonl'.length)
    if (known.has(id)) return
    const path = join(dir, f)
    const [t, st] = await Promise.all([readTranscript(path), stat(path)])
    forgetTranscript(path)
    if (!t.hasUser) return // fichier sans vraie conversation
    const m = meta.get(id)
    added.push({
      id,
      projectId,
      // Renommage manuel > titre généré par Claude > premier message.
      title: m?.name ?? (t.custom || t.ai || t.first.slice(0, 80) || 'Conversation importée'),
      status: m?.archived ? 'done' : 'todo',
      archived: m?.archived,
      started: true,
      createdAt: st.mtimeMs
    })
  })
  // Les discussions déjà importées reprennent aussi le nom donné dans Switchboard.
  const cur = getStore()
  const renamed = cur.sessions.map((s) => {
    const m = meta.get(s.id)
    return s.projectId === projectId && m ? { ...s, title: m.name ?? s.title, archived: m.archived || s.archived } : s
  })
  saveStore({ ...cur, sessions: [...renamed, ...added] })
  return added.length
}

// Dossier de travail d'une conversation : il figure dans les premières lignes, inutile de lire la suite.
async function firstCwd(path: string): Promise<string> {
  const fh = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await fh.read(Buffer.alloc(256 * 1024), 0, 256 * 1024, 0)
    return /"cwd":"([^"]+)"/.exec(buffer.toString('utf8', 0, bytesRead))?.[1] ?? ''
  } finally {
    await fh.close()
  }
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
      path = await firstCwd(join(root, d, f))
      if (path) break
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
