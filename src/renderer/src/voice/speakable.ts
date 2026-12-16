const MAX = 1200 // au-delà, la lecture devient pénible : la suite se lit à l'écran

// Transforme une réponse en markdown en texte agréable à écouter.
export function speakable(md: string): string {
  let t = md
    .replace(/```[\s\S]*?(```|$)/g, '\n(Extrait de code à l\'écran.)\n')
    .replace(/(^[ \t]*\|.*\|[ \t]*(\n|$))+/gm, '\n(Tableau à l\'écran.)\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'lien à l\'écran')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/<\/?[a-z][^>\n]*>/gi, '')
    .replace(/^[ \t]*(#{1,6}|>|[-*+])[ \t]+/gm, '')
    .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, '')
    .replace(/(\*\*|__|~~)/g, '')
    .replace(/(^|[\s(])[*_](\S(?:[^*_\n]*\S)?)[*_](?=$|[\s.,;:!?)])/gm, '$1$2')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    // « [[…]] » est une commande pour la synthèse vocale de macOS.
    .replace(/\[\[|\]\]/g, ' ')
  // Une pause entre deux lignes, même sans ponctuation (titres, puces).
  t = t
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /[\p{L}\p{N}]/u.test(l))
    .map((l) => (/[.!?…:;,)]$/.test(l) ? l : l + '.'))
    .join('\n')
  if (t.length <= MAX) return t
  const cut = t.slice(0, MAX)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return (end > MAX / 2 ? cut.slice(0, end + 1) : cut + '…') + '\nLa suite est à l\'écran.'
}
