import type { SearchHit } from '../shared/types'
import { getStore } from './store'
import { eachLimited, readTranscript } from './transcripts'
import { sessionTranscript } from './usage'

const BEFORE = 40
const AFTER = 110

// Cherche dans toutes les discussions de tous les projets. Pour chacune : le passage le plus récent qui correspond.
export async function searchSessions(query: string): Promise<SearchHit[]> {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const { sessions, projects } = getStore()
  const hits: SearchHit[] = []
  await eachLimited(sessions, async (s) => {
    const project = projects.find((p) => p.id === s.projectId)
    if (!project) return
    try {
      const { texts } = await readTranscript(sessionTranscript(s, project))
      for (let i = texts.length - 1; i >= 0; i--) {
        const at = texts[i].toLowerCase().indexOf(q)
        if (at === -1) continue
        const from = Math.max(0, at - BEFORE)
        const to = at + q.length + AFTER
        const clean = (t: string) => t.replace(/\s+/g, ' ')
        hits.push({
          id: s.id,
          before: (from > 0 ? '…' : '') + clean(texts[i].slice(from, at)).trimStart(),
          match: texts[i].slice(at, at + q.length),
          after: clean(texts[i].slice(at + q.length, to)).trimEnd() + (to < texts[i].length ? '…' : '')
        })
        return
      }
    } catch {
      /* pas encore de transcript */
    }
  })
  return hits
}
