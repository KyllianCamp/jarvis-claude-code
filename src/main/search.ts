import { readFile, stat } from 'fs/promises'
import { getStore } from './store'
import { sessionTranscript } from './usage'

// Texte des messages (utilisateur + assistant) par transcript, mis en cache tant que le fichier ne change pas.
const cache = new Map<string, { mtime: number; text: string }>()

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : '')).join(' ')
  return ''
}

async function transcriptText(path: string): Promise<string> {
  const mtime = (await stat(path)).mtimeMs
  const hit = cache.get(path)
  if (hit && hit.mtime === mtime) return hit.text
  const parts: string[] = []
  for (const line of (await readFile(path, 'utf8')).split('\n')) {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue
    try {
      const d = JSON.parse(line)
      if (!d.isMeta) parts.push(textOf(d.message?.content))
    } catch {
      /* ligne partielle */
    }
  }
  const text = parts.join('\n').toLowerCase()
  cache.set(path, { mtime, text })
  return text
}

// Cherche dans toutes les discussions de tous les projets.
export async function searchSessions(query: string): Promise<string[]> {
  const q = query.trim().toLowerCase()
  const store = getStore()
  if (!q) return []
  const hits = await Promise.all(
    store.sessions.map(async (s) => {
        const project = store.projects.find((p) => p.id === s.projectId)
        if (!project) return null
        try {
          return (await transcriptText(sessionTranscript(s, project))).includes(q) ? s.id : null
        } catch {
          return null // pas encore de transcript
        }
      })
  )
  return hits.filter((id): id is string => id !== null)
}
