import { open, stat } from 'fs/promises'

const cache = new Map<string, { mtime: number; ts: number }>()
const CHUNK = 256 * 1024

// Horodatage du dernier vrai message (utilisateur ou assistant) d'un transcript.
// La date du fichier ne convient pas : Claude Code y réécrit des métadonnées à chaque ouverture.
function lastMessageTs(text: string): number | null {
  const lines = text.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]
    if (!line.includes('"timestamp"') || !(line.includes('"type":"user"') || line.includes('"type":"assistant"'))) continue
    try {
      const d = JSON.parse(line)
      if ((d.type === 'user' || d.type === 'assistant') && !d.isMeta && d.timestamp) {
        const t = Date.parse(d.timestamp)
        if (!Number.isNaN(t)) return t
      }
    } catch {
      /* première ligne du chunk potentiellement tronquée */
    }
  }
  return null
}

export async function lastMessageTime(path: string): Promise<number | null> {
  const st = await stat(path)
  const hit = cache.get(path)
  if (hit && hit.mtime === st.mtimeMs) return hit.ts

  const fh = await open(path, 'r')
  try {
    // On lit la fin du fichier, et on l'agrandit seulement si aucun message n'y figure.
    for (let size = CHUNK; ; size *= 4) {
      const len = Math.min(size, st.size)
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, st.size - len)
      const ts = lastMessageTs(buf.toString('utf8'))
      if (ts !== null) {
        cache.set(path, { mtime: st.mtimeMs, ts })
        return ts
      }
      if (len >= st.size) return null
    }
  } finally {
    await fh.close()
  }
}
