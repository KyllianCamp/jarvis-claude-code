import { readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { getStore } from './store'
import type { Project, Session, Usage } from '../shared/types'

// Claude Code stocke les transcripts dans ~/.claude/projects/<chemin avec / et . remplacés par ->/<id>.jsonl
export const encode = (p: string) => p.replace(/[/.]/g, '-')

export const projectDir = (projectPath: string) => join(homedir(), '.claude', 'projects', encode(projectPath))
export const transcriptPath = (projectPath: string, sessionId: string) => join(projectDir(projectPath), `${sessionId}.jsonl`)

// Dossier où tourne Claude pour une discussion : son worktree s'il en a un. Le transcript est rangé d'après ce dossier.
export const sessionCwd = (s: Session, p: Project) => s.worktree?.path ?? p.path
export const sessionTranscript = (s: Session, p: Project) => transcriptPath(sessionCwd(s, p), s.id)

export function readUsage(sessionId: string): Usage | null {
  const store = getStore()
  const session = store.sessions.find((s) => s.id === sessionId)
  const project = session && store.projects.find((p) => p.id === session.projectId)
  if (!project) return null

  let raw: string
  try {
    raw = readFileSync(sessionTranscript(session, project), 'utf8')
  } catch {
    return null
  }

  // Un même message apparaît plusieurs fois pendant le streaming : on garde la dernière occurrence.
  const byMessage = new Map<string, any>()
  let model = ''
  for (const line of raw.split('\n')) {
    if (!line) continue
    try {
      const m = JSON.parse(line).message
      if (m?.usage && m.model !== '<synthetic>') {
        byMessage.set(m.id ?? String(byMessage.size), m.usage)
        model = m.model
      }
    } catch {
      /* ligne partielle */
    }
  }

  const u: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, context: 0, messages: byMessage.size, model }
  let last: any
  for (const x of byMessage.values()) {
    u.input += x.input_tokens ?? 0
    u.output += x.output_tokens ?? 0
    u.cacheRead += x.cache_read_input_tokens ?? 0
    u.cacheWrite += x.cache_creation_input_tokens ?? 0
    last = x
  }
  if (last) u.context = (last.input_tokens ?? 0) + (last.cache_read_input_tokens ?? 0) + (last.cache_creation_input_tokens ?? 0)
  return u
}
