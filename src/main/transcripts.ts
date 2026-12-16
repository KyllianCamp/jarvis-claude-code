import { existsSync } from 'fs'
import { open, stat } from 'fs/promises'

// Commande ou modification de fichier demandée par Claude (heures en secondes).
export interface ToolCall {
  start: number
  end: number | null // pas encore terminée
  cwd: string
  gone: boolean // le dossier où elle a tourné n'existe plus (worktree supprimé)
  background: boolean
  text: string // commande, ou chemin du fichier modifié
}

// Lecture des transcripts Claude Code. Un fichier peut dépasser 20 Mo et grossit sans cesse : on n'en lit que la
// suite ajoutée depuis la dernière fois, et on ne garde que le texte des messages (pas les résultats d'outils).
export interface Transcript {
  custom: string // titre donné via /rename
  ai: string // titre généré par Claude (le dernier est le plus à jour)
  first: string // premier message de l'utilisateur
  cwd: string // dossier de travail au début de la conversation
  hasUser: boolean // contient une vraie conversation
  texts: string[] // messages (utilisateur et assistant), dans l'ordre
  calls: ToolCall[] // commandes et modifications de fichiers
  running: Map<string, ToolCall> // celles dont le résultat n'est pas encore lu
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

const seconds = (iso: unknown) => Date.parse(String(iso)) / 1000
const WRITERS = new Set(['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const MAX_COMMAND = 20_000

function readCalls(d: any, t: Transcript) {
  if (!Array.isArray(d.message?.content) || !d.timestamp) return
  for (const c of d.message.content) {
    if (c?.type !== 'tool_use' || !WRITERS.has(c.name)) continue
    const i = c.input ?? {}
    const call: ToolCall = {
      start: seconds(d.timestamp),
      end: null,
      cwd: d.cwd ?? '',
      gone: !!d.cwd && !existsSync(d.cwd),
      background: !!i.run_in_background,
      text: String(i.command ?? i.file_path ?? i.notebook_path ?? '').slice(0, MAX_COMMAND)
    }
    t.calls.push(call)
    t.running.set(c.id, call)
  }
}

function readResult(line: string, t: Transcript) {
  const ids = [...line.matchAll(/"tool_use_id":"([^"]+)"/g)].map((m) => m[1]).filter((id) => t.running.has(id))
  if (!ids.length) return
  try {
    const end = seconds(JSON.parse(line).timestamp)
    for (const id of ids) {
      t.running.get(id)!.end = end
      t.running.delete(id)
    }
  } catch {
    /* ligne illisible */
  }
}

function readLine(line: string, t: Transcript) {
  if (!t.cwd) t.cwd = /"cwd":"((?:[^"\\]|\\.)+)"/.exec(line)?.[1] ?? ''
  const title = line.includes('"custom-title"') || line.includes('"ai-title"')
  const user = line.includes('"type":"user"')
  if (user) t.hasUser = true
  if (t.running.size && line.includes('"type":"tool_result"')) readResult(line, t)
  // Les résultats d'outils sont de loin les lignes les plus lourdes : leur contenu n'a pas d'intérêt ici.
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
    if (d.type === 'assistant') readCalls(d, t)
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
  if (!e || st.size < e.offset) e = { offset: 0, mtime: 0, data: { custom: '', ai: '', first: '', cwd: '', hasUser: false, texts: [], calls: [], running: new Map() } }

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
