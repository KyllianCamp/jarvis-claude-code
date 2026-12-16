import { open, stat } from 'fs/promises'

// Lecture des transcripts Claude Code. Un fichier peut dépasser 20 Mo et grossit sans cesse : on n'en lit que la
// suite ajoutée depuis la dernière fois, et on ne garde que le texte des messages (pas les résultats d'outils).
export interface Transcript {
  custom: string // titre donné via /rename
  ai: string // titre généré par Claude (le dernier est le plus à jour)
  first: string // premier message de l'utilisateur
  cwd: string // dossier de travail au début de la conversation
  hasUser: boolean // contient une vraie conversation
  texts: string[] // messages (utilisateur et assistant), dans l'ordre
}

interface Entry {
  offset: number // octets déjà lus, jusqu'à la dernière ligne complète
  mtime: number
  data: Transcript
}

const CHUNK = 1 << 20
const NEWLINE = 10
const cache = new Map<string, Entry>()
const pending = new Map<string, Promise<Transcript>>()

const textOf = (content: unknown): string => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (c?.type === 'text' ? c.text : '')).join(' ').trim()
  return ''
}

function readLine(line: string, t: Transcript) {
  if (!t.cwd) t.cwd = /"cwd":"((?:[^"\\]|\\.)+)"/.exec(line)?.[1] ?? ''
  const title = line.includes('"custom-title"') || line.includes('"ai-title"')
  const user = line.includes('"type":"user"')
  if (user) t.hasUser = true
  // Les résultats d'outils sont de loin les lignes les plus lourdes, sans intérêt ici.
  if (!title && (!(user || line.includes('"type":"assistant"')) || line.includes('"type":"tool_result"'))) return
  let d: any
  try {
    d = JSON.parse(line)
  } catch {
    return
  }
  if (d.type === 'custom-title' && d.customTitle) t.custom = d.customTitle
  else if (d.type === 'ai-title' && d.aiTitle) t.ai = d.aiTitle
  else if ((d.type === 'user' || d.type === 'assistant') && !d.isMeta) {
    const text = textOf(d.message?.content)
    if (!text) return
    t.texts.push(text)
    if (!t.first && d.type === 'user') t.first = text.replace(/<[^>]+>[^<]*<\/[^>]+>/g, '').trim()
  }
}

async function refresh(path: string): Promise<Transcript> {
  const st = await stat(path)
  let e = cache.get(path)
  if (e && e.mtime === st.mtimeMs && e.offset <= st.size) return e.data
  // Fichier raccourci (réécrit) : on repart du début.
  if (!e || st.size < e.offset) e = { offset: 0, mtime: 0, data: { custom: '', ai: '', first: '', cwd: '', hasUser: false, texts: [] } }

  const fh = await open(path, 'r')
  try {
    const buf = Buffer.allocUnsafe(CHUNK)
    let rest: Buffer[] = [] // ligne à cheval sur plusieurs blocs
    let pos = e.offset
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, CHUNK, pos)
      if (!bytesRead) break
      let start = 0
      for (let nl = buf.indexOf(NEWLINE, 0); nl !== -1 && nl < bytesRead; nl = buf.indexOf(NEWLINE, start)) {
        const part = buf.subarray(start, nl)
        readLine((rest.length ? Buffer.concat([...rest, part]) : part).toString('utf8'), e.data)
        rest = []
        start = nl + 1
        e.offset = pos + start
      }
      if (start < bytesRead) rest.push(Buffer.from(buf.subarray(start, bytesRead)))
      pos += bytesRead
    }
  } finally {
    await fh.close()
  }
  e.mtime = st.mtimeMs
  cache.set(path, e)
  return e.data
}

// Une seule lecture à la fois par fichier ; échoue si le transcript n'existe pas encore.
export function readTranscript(path: string): Promise<Transcript> {
  let p = pending.get(path)
  if (!p) {
    p = refresh(path).finally(() => pending.delete(path))
    pending.set(path, p)
  }
  return p
}

// Pour un passage unique (import) : ne pas garder en mémoire des conversations qui ne seront peut-être jamais ouvertes.
export const forgetTranscript = (path: string) => void cache.delete(path)

// Applique `fn` à chaque élément, quelques-uns à la fois.
export async function eachLimited<T>(items: T[], fn: (item: T) => Promise<void>, limit = 4): Promise<void> {
  const queue = [...items]
  await Promise.all(Array.from({ length: limit }, async () => {
    for (let x = queue.shift(); x !== undefined; x = queue.shift()) await fn(x)
  }))
}
