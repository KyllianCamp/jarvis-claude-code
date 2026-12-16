import type { Terminal } from '@xterm/xterm'

// Ce que montre l'écran de Claude Code, utile à la conversation vocale.
export interface Screen {
  text: string // contenu de la zone de saisie ('' si vide)
  hint: boolean // texte grisé (suggestion, ou dictée pas encore validée)
  dictation: 'idle' | 'warmup' | 'recording' | 'processing'
  busy: boolean // Claude travaille
}

const RULE = /^\s*─{10,}/

// La zone de saisie est encadrée par deux filets, et sa première ligne commence par « ❯ ».
// Renvoie null si elle n'est pas affichée (demande d'autorisation, menu, démarrage) : rien ne doit alors être tapé.
export function readScreen(term: Terminal): Screen | null {
  const buf = term.buffer.active
  const line = (y: number) => buf.getLine(buf.baseY + y)?.translateToString(true) ?? ''
  let bottom = term.rows - 1
  while (bottom >= 0 && !RULE.test(line(bottom))) bottom--
  let top = bottom - 1
  while (top >= 0 && !RULE.test(line(top))) top--
  if (top < 0 || bottom - top < 2 || !/^\s*❯(\s|$)/.test(line(top + 1))) return null

  const rows: string[] = []
  for (let y = top + 1; y < bottom; y++) rows.push(line(y))
  // Le curseur de la dictée est un bloc (▁ à █) qui suit le niveau du micro : il ne fait pas partie du texte.
  const text = rows.join(' ').replace('❯', '').replace(/[▀-▟]/g, '').replace(/\s+/g, ' ').trim()

  const first = buf.getLine(buf.baseY + top + 1)
  const start = line(top + 1).indexOf('❯') + 2
  let hint = false
  for (let x = start; x < term.cols; x++) {
    const c = first?.getCell(x)
    // Le premier caractère peut être sous le curseur, donc sans grisé : on juge sur le suivant.
    if (x > start && c?.getChars().trim()) {
      hint = !!c.isDim()
      break
    }
  }

  let footer = ''
  for (let y = bottom + 1; y < term.rows; y++) footer += line(y) + '\n'
  const dictation = /keep holding…/.test(footer)
    ? 'warmup'
    : /listening…|\bREC\b.*tap to send/.test(footer)
      ? 'recording'
      : /(Transcribing|processing)…/.test(footer)
        ? 'processing'
        : 'idle'
  return { text, hint, dictation, busy: /esc to interrupt/.test(footer) }
}
