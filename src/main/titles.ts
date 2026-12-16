import { readFile, stat } from 'fs/promises'
import { getStore } from './store'
import { sessionTranscript } from './usage'
import { ticketKeys } from '../shared/tickets'

const cache = new Map<string, { mtime: number; title: string | null }>()

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : '')).join(' ')
  return ''
}

// Titre généré par Claude Code (`ai-title`, le dernier est le plus à jour), sinon celui donné via /rename.
// Si le premier message cite un ticket Jira absent du titre, on le place devant : le lien vers le ticket s'appuie dessus.
function titleOf(raw: string): string | null {
  let custom = '', ai = '', firstKey = ''
  let seenFirst = false
  for (const line of raw.split('\n')) {
    if (!line) continue
    const isTitle = line.includes('"ai-title"') || line.includes('"custom-title"')
    const isUser = !seenFirst && line.includes('"type":"user"')
    if (!isTitle && !isUser) continue
    let d: any
    try {
      d = JSON.parse(line)
    } catch {
      continue
    }
    if (d.type === 'custom-title' && d.customTitle) custom = d.customTitle
    else if (d.type === 'ai-title' && d.aiTitle) ai = d.aiTitle
    else if (d.type === 'user' && !d.isMeta) {
      const t = textOf(d.message?.content).replace(/<[^>]+>[^<]*<\/[^>]+>/g, '')
      if (t.trim()) {
        seenFirst = true
        firstKey = ticketKeys(t)[0] ?? ''
      }
    }
  }
  const title = (custom || ai).trim()
  if (!title) return null
  return firstKey && !title.includes(firstKey) ? `${firstKey} ${title}` : title
}

// Titres automatiques des discussions demandées ; un transcript n'est relu que s'il a changé.
export async function autoTitles(ids: string[]): Promise<Record<string, string>> {
  const { sessions, projects } = getStore()
  const out: Record<string, string> = {}
  await Promise.all(
    ids.map(async (id) => {
      const s = sessions.find((x) => x.id === id)
      const p = s && projects.find((x) => x.id === s.projectId)
      if (!p) return
      const file = sessionTranscript(s!, p)
      try {
        const mtime = (await stat(file)).mtimeMs
        let c = cache.get(id)
        if (!c || c.mtime !== mtime) {
          c = { mtime, title: titleOf(await readFile(file, 'utf8')) }
          cache.set(id, c)
        }
        if (c.title) out[id] = c.title
      } catch {
        /* pas encore de transcript */
      }
    })
  )
  return out
}
