import type { Terminal } from '@xterm/xterm'

const RULE = /^\s*─{10,}/

// Ce que montre l'écran de Claude Code. La zone de saisie est encadrée par deux filets et commence par « ❯ » :
// null si elle n'est pas affichée (demande d'autorisation, menu, démarrage).
export function readScreen(term: Terminal): { busy: boolean } | null {
  const buf = term.buffer.active
  const line = (y: number) => buf.getLine(buf.baseY + y)?.translateToString(true) ?? ''
  let bottom = term.rows - 1
  while (bottom >= 0 && !RULE.test(line(bottom))) bottom--
  let top = bottom - 1
  while (top >= 0 && !RULE.test(line(top))) top--
  if (top < 0 || bottom - top < 2 || !/^\s*❯(\s|$)/.test(line(top + 1))) return null
  let footer = ''
  for (let y = bottom + 1; y < term.rows; y++) footer += line(y) + '\n'
  return { busy: /esc to interrupt/.test(footer) }
}
