import { open, readdir, readFile, stat } from 'fs/promises'
import { join } from 'path'
import type { Subagent, SubagentPage, SubagentStep } from '../shared/types'
import { startedAt } from './pty'
import { getStore } from './store'
import { sessionTranscript } from './usage'

// Agents lancés par Claude dans une discussion. Claude Code tient pour chacun un fichier de conversation
// (agent-<id>.jsonl) et une fiche (agent-<id>.meta.json) avec son nom et l'indicateur de fin.

const MAX_TEXT = 6000
const MAX_READ = 4 << 20 // par lecture ; la suite vient à la lecture suivante

function folderOf(sessionId: string): string | null {
  const { sessions, projects } = getStore()
  const session = sessions.find((s) => s.id === sessionId)
  const project = session && projects.find((p) => p.id === session.projectId)
  return session && project ? join(sessionTranscript(session, project).replace(/\.jsonl$/, ''), 'subagents') : null
}

export async function listSubagents(sessionId: string): Promise<Subagent[]> {
  const dir = folderOf(sessionId)
  if (!dir) return []
  const since = startedAt(sessionId)
  const metas = (await readdir(dir).catch(() => [])).filter((f) => /^agent-[\w-]+\.meta\.json$/.test(f))
  const all = await Promise.all(
    metas.map(async (f): Promise<Subagent | null> => {
      try {
        const id = f.slice('agent-'.length, -'.meta.json'.length)
        const [meta, st] = await Promise.all([readFile(join(dir, f), 'utf8').then(JSON.parse), stat(join(dir, `agent-${id}.jsonl`))])
        // Sans indicateur de fin, l'agent tourne encore, sauf si Claude a été relancé depuis.
        const state = meta.finished ? 'done' : since && st.mtimeMs >= since ? 'working' : 'stopped'
        return { id, title: meta.description || meta.agentType || 'Agent', type: meta.agentType ?? '', state, started: st.birthtimeMs, updated: st.mtimeMs }
      } catch {
        return null // fiche en cours d'écriture
      }
    })
  )
  return all.filter((a) => a !== null).sort((a, b) => a.started - b.started)
}

const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… suite non affichée` : s)
const plain = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c) => (c?.type === 'text' ? c.text : c?.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n')
      : ''

function stepsOf(line: string, first: boolean): SubagentStep[] {
  let d: any
  try {
    d = JSON.parse(line)
  } catch {
    return []
  }
  const content = d.message?.content
  if (d.type === 'user') {
    if (Array.isArray(content) && content.some((c) => c?.type === 'tool_result')) {
      return content
        .filter((c) => c?.type === 'tool_result')
        .map((c) => ({ kind: 'result', id: c.tool_use_id, text: clip(plain(c.content)), error: !!c.is_error }))
    }
    const text = plain(content).trim()
    if (!text || d.isMeta || text.startsWith('<system-reminder>')) return []
    return [{ kind: first ? 'prompt' : 'message', text: clip(text) }]
  }
  if (d.type !== 'assistant' || !Array.isArray(content)) return []
  return content.flatMap((c): SubagentStep[] => {
    if (c?.type === 'text' && c.text.trim()) return [{ kind: 'text', text: c.text }]
    if (c?.type !== 'tool_use') return []
    const i = c.input ?? {}
    // Le rapport final est rendu par un outil.
    if (c.name === 'SubagentHandback') return [{ kind: 'report', text: String(i.message ?? '') }]
    const detail = i.command ?? i.file_path ?? i.pattern ?? i.url ?? i.query ?? i.prompt ?? (Object.keys(i).length ? JSON.stringify(i, null, 2) : '')
    return [{ kind: 'tool', id: c.id, name: c.name, title: i.description ? String(i.description) : undefined, text: clip(String(detail)) }]
  })
}

// Étapes écrites depuis `offset`. Seules les lignes complètes sont lues.
export async function readSubagent(sessionId: string, agentId: string, offset: number): Promise<SubagentPage> {
  const dir = folderOf(sessionId)
  if (!dir || !/^[\w-]+$/.test(agentId)) throw new Error('Agent inconnu')
  const fh = await open(join(dir, `agent-${agentId}.jsonl`), 'r')
  try {
    const { size } = await fh.stat()
    const start = offset <= size ? offset : 0
    let length = Math.min(size - start, MAX_READ)
    let buf = Buffer.alloc(0)
    let end = -1
    // Une ligne peut dépasser la taille de lecture (image) : on élargit jusqu'à en trouver la fin.
    while (length > 0) {
      buf = Buffer.alloc(length)
      await fh.read(buf, 0, length, start)
      end = buf.lastIndexOf(10)
      if (end !== -1 || start + length >= size) break
      length = Math.min(size - start, length * 2)
    }
    if (end === -1) return { steps: [], next: start, restart: start !== offset }
    const lines = buf.subarray(0, end).toString('utf8').split('\n')
    return { steps: lines.flatMap((l, i) => stepsOf(l, start === 0 && i === 0)), next: start + end + 1, restart: start !== offset }
  } finally {
    await fh.close()
  }
}
