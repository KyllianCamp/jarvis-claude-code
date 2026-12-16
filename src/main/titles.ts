import { getStore } from './store'
import { eachLimited, readTranscript, type Transcript } from './transcripts'
import { sessionTranscript } from './usage'
import { ticketKeys } from '../shared/tickets'

// Titre donné via /rename, sinon celui généré par Claude Code.
// Si le premier message cite un ticket Jira absent du titre, on le place devant : le lien vers le ticket s'appuie dessus.
function titleOf(t: Transcript): string | null {
  const title = (t.custom || t.ai).trim()
  if (!title) return null
  const key = ticketKeys(t.first)[0]
  return key && !title.includes(key) ? `${key} ${title}` : title
}

export async function autoTitles(ids: string[]): Promise<Record<string, string>> {
  const { sessions, projects } = getStore()
  const out: Record<string, string> = {}
  await eachLimited(ids, async (id) => {
    const s = sessions.find((x) => x.id === id)
    const p = s && projects.find((x) => x.id === s.projectId)
    if (!p) return
    try {
      const title = titleOf(await readTranscript(sessionTranscript(s!, p)))
      if (title) out[id] = title
    } catch {
      /* pas encore de transcript */
    }
  })
  return out
}
