import type { Terminal } from '@xterm/xterm'
import { MAC } from './platform'

// Sélection au clavier dans la zone de saisie de Claude Code, qui ne la propose pas : Maj+flèches y déplace
// seulement le curseur. Le texte est relu à l'écran ; la sélection est dessinée par le terminal, et effacer ou
// remplacer se traduit en touches que Claude comprend (flèches et retour arrière).

// Un pas du curseur : un caractère visible, un élément comme « [Image #1] », ou un passage à la ligne.
interface Unit {
  row: number // à partir de la première ligne de la saisie
  col: number
  text: string
}

interface Prompt {
  top: number // ligne du tampon où commence la saisie
  rows: string[] // lignes affichées, sans les espaces finaux
  units: Unit[] // la position i est juste avant units[i]
  end: { row: number; col: number }
  caret: number
}

interface Selection extends Prompt {
  anchor: number
}

const MARGIN = 2 // « ❯ » puis espace, et retrait équivalent sur les lignes suivantes
const RULE = /─{10}/
const ATOMIC = /\[(?:Pasted text|Image|\.\.\.Truncated text) #\d+[^\]]*\]/g
const LEFT = '\x1b[D'
const RIGHT = '\x1b[C'
const BACKSPACE = '\x7f'
const DELETIONS = new Set([BACKSPACE, '\b', '\x1b[3~', '\x1b\x7f', '\x17', '\x1bd'])
const SETTLE = 250 // délai avant de vérifier où Claude a placé son curseur
const PATIENCE = 1500 // au-delà, un curseur mal placé n'est plus un simple retard
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const sameText = (a: Prompt, b: Prompt) => a.rows.join('\n').trimEnd() === b.rows.join('\n').trimEnd()
const isWord = (s: string) => /[\p{L}\p{N}_]/u.test(s)

function readPrompt(term: Terminal): Prompt | null {
  const buf = term.buffer.active
  const line = (y: number) => buf.getLine(y)?.translateToString(true) ?? ''
  const cursorRow = buf.baseY + buf.cursorY
  if (buf.cursorX < MARGIN) return null
  // La saisie est entre deux traits horizontaux ; ailleurs (autorisation, menu), les touches passent telles quelles.
  let top = cursorRow
  while (top > 0 && !RULE.test(line(top - 1))) {
    if (cursorRow - top > 500) return null
    top--
  }
  if (!top || !/^[^\s─]\s/.test(line(top) + ' ')) return null
  let bottom = cursorRow
  while (!/^─{10}/.test(line(bottom))) if (++bottom >= buf.length) return null

  const rows: string[] = []
  const units: Unit[] = []
  const width = term.cols - MARGIN - 2 // largeur de texte utilisée par Claude avant d'aller à la ligne
  let caret = -1
  let end = { row: 0, col: MARGIN }
  const lines = []
  for (let y = top; y < bottom; y++) {
    const cells: { col: number; text: string }[] = []
    const l = buf.getLine(y)!
    let filled = 0
    for (let x = MARGIN; x < term.cols; x++) {
      const c = l.getCell(x)
      if (!c || !c.getWidth()) continue
      // Claude compte deux cases pour un emoji, le terminal une seule : la suivante reste vide.
      const before = cells[cells.length - 1]
      if (!c.getChars() && before?.col === x - 1 && /\p{Emoji_Presentation}|\uFE0F/u.test(before.text)) continue
      // Texte estompé : exemple ou suggestion de Claude, pas ce que l'utilisateur a écrit.
      if (c.isDim() && c.getChars().trim()) break
      cells.push({ col: x, text: c.getChars() || ' ' })
      if (c.getChars().trim()) filled = cells.length
    }
    // Les espaces finaux ne se voient que si le curseur est après eux.
    const shown = y === cursorRow ? Math.max(filled, cells.findIndex((c) => c.col >= buf.cursorX)) : filled
    lines.push(cells.slice(0, shown))
    rows.push(cells.slice(0, filled).map((c) => c.text).join(''))
  }

  lines.forEach((cells, row) => {
    const text = cells.map((c) => c.text).join('')
    // Colonne de chaque caractère de `text`
    const cols: number[] = []
    for (const c of cells) for (let i = 0; i < c.text.length; i++) cols.push(c.col)
    const last = columnAfter(term, top + row, cells)
    const at = (i: number) => cols[i] ?? last
    const push = (i: number, s: string) => {
      if (top + row === cursorRow && caret === -1 && at(i) >= buf.cursorX) caret = units.length
      units.push({ row, col: at(i), text: s })
    }
    let i = 0
    for (const m of text.matchAll(ATOMIC)) {
      for (const g of graphemes.segment(text.slice(i, m.index))) push(i + g.index, g.segment)
      push(m.index!, m[0])
      i = m.index! + m[0].length
    }
    const tail = i
    for (const g of graphemes.segment(text.slice(tail))) push(tail + g.index, g.segment)
    end = { row, col: last }
    if (top + row === cursorRow && caret === -1) caret = units.length
    if (row === lines.length - 1) return
    // Fin de ligne affichée : mot trop long coupé (aucun caractère), sinon retour à la ligne ou espace masqué.
    const next = /^\S*/.exec(rows[row + 1])![0].length
    const word = /\S*$/.exec(text)![0].length
    if (text.length >= width && next && word + next > width) return
    units.push({ row, col: last, text: text.length + 1 + next > width && next ? ' ' : '\n' })
  })
  return { top, rows, units, end, caret }
}

// Colonne qui suit le dernier caractère d'une ligne.
function columnAfter(term: Terminal, y: number, cells: { col: number }[]): number {
  const last = cells[cells.length - 1]
  return last ? last.col + (term.buffer.active.getLine(y)!.getCell(last.col)?.getWidth() || 1) : MARGIN
}

export class PromptSelection {
  private sel: Selection | null = null
  private painting = false
  private timer?: ReturnType<typeof setTimeout>
  private lastOutput = 0
  private lastMove = 0

  constructor(private term: Terminal, private send: (data: string) => void) {
    term.onWriteParsed(() => {
      this.lastOutput = performance.now()
      if (this.sel) this.follow()
    })
    // Sélection à la souris : elle remplace celle du clavier. Le terminal efface aussi la surbrillance juste avant
    // de transmettre une touche : ce cas-là est traité par `input`.
    term.onSelectionChange(() => !this.painting && term.hasSelection() && this.forget())
    term.element?.addEventListener('mousedown', () => this.clear())
    term.onResize(() => this.clear())
  }

  get active() {
    return !!this.sel && this.sel.anchor !== this.sel.caret
  }

  dispose() {
    clearTimeout(this.timer)
    this.sel = null
  }

  // Traite un raccourci de sélection ; renvoie vrai si la touche ne doit pas aller plus loin.
  key(e: KeyboardEvent): boolean {
    if (!MAC) return this.keyOther(e)
    if (e.type !== 'keydown' || e.isComposing || e.ctrlKey) return false
    const k = e.key
    if (e.metaKey && !e.shiftKey && !e.altKey) {
      if (k === 'a') return this.selectAll()
      if (k === 'c') return this.copy()
      if (k === 'x') return this.cut()
      return false
    }
    if (!e.shiftKey || !/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(k)) return false
    const s = this.begin()
    if (!s) return false
    const start = k === 'Home' || (k === 'ArrowLeft' && e.metaKey)
    const finish = k === 'End' || (k === 'ArrowRight' && e.metaKey)
    let to = s.caret
    if (start || finish) to = this.lineEdge(s, start)
    else if (k === 'ArrowUp') to = e.metaKey ? 0 : this.vertical(s, -1)
    else if (k === 'ArrowDown') to = e.metaKey ? s.units.length : this.vertical(s, 1)
    else to = e.altKey ? this.word(s, k === 'ArrowLeft' ? -1 : 1) : s.caret + (k === 'ArrowLeft' ? -1 : 1)
    this.moveTo(s, to)
    return true
  }

  // Hors macOS : Maj + flèches, Ctrl+Maj + flèches par mot, Maj + Début/Fin pour la ligne ; Ctrl+Maj+A, C, X.
  // Ctrl seul reste au terminal (Ctrl+A, Ctrl+C… ont leur sens dans Claude Code).
  private keyOther(e: KeyboardEvent): boolean {
    if (e.type !== 'keydown' || e.isComposing || e.metaKey || e.altKey || !e.shiftKey) return false
    const k = e.key
    if (e.ctrlKey && k.length === 1) {
      const letter = k.toLowerCase()
      if (letter === 'a') return this.selectAll()
      if (letter === 'c') return this.copy()
      if (letter === 'x') return this.cut()
      return false
    }
    if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(k)) return false
    if (e.ctrlKey && (k === 'ArrowUp' || k === 'ArrowDown')) return false
    const s = this.begin()
    if (!s) return false
    let to = s.caret
    if (k === 'Home' || k === 'End') to = e.ctrlKey ? (k === 'Home' ? 0 : s.units.length) : this.lineEdge(s, k === 'Home')
    else if (k === 'ArrowUp' || k === 'ArrowDown') to = this.vertical(s, k === 'ArrowUp' ? -1 : 1)
    else to = e.ctrlKey ? this.word(s, k === 'ArrowLeft' ? -1 : 1) : s.caret + (k === 'ArrowLeft' ? -1 : 1)
    this.moveTo(s, to)
    return true
  }

  // Texte envoyé par le terminal ; renvoie vrai s'il a été pris en charge ici.
  input(d: string): boolean {
    if (!this.sel) return false
    // Rapports du terminal (focus, souris, identification) : rien à voir avec la saisie.
    if (/^\x1b(\[[IO<?>]|\[M|P|\]|\[\d+;\d+R)/.test(d)) return false
    if (!this.active) {
      this.clear()
      return false
    }
    const s = this.sel
    const arrow = /^\x1b[[O]([CD])$/.exec(d)?.[1]
    if (arrow) {
      this.walk(s.caret, arrow === 'D' ? Math.min(s.anchor, s.caret) : Math.max(s.anchor, s.caret))
      this.clear()
      return true
    }
    // Le texte a changé sans nous : ne rien effacer à l'aveugle.
    const now = readPrompt(this.term)
    if (now && !sameText(now, s)) {
      this.clear()
      return false
    }
    if (DELETIONS.has(d)) return this.remove()
    const text = d.startsWith('\x1b[200~') || (d.charCodeAt(0) >= 32 && !DELETIONS.has(d))
    if (!text) {
      this.clear()
      return false
    }
    this.remove()
    this.send(d)
    return true
  }

  copy(): boolean {
    if (!this.active) return false
    const { anchor, caret, units } = this.sel!
    navigator.clipboard.writeText(units.slice(Math.min(anchor, caret), Math.max(anchor, caret)).map((u) => u.text).join(''))
    return true
  }

  cut(): boolean {
    return this.copy() && this.remove()
  }

  private selectAll(): boolean {
    const s = this.begin()
    if (!s) return false
    s.anchor = 0
    this.moveTo(s, s.units.length)
    return true
  }

  private begin(): Selection | null {
    if (this.sel) return this.sel
    const p = readPrompt(this.term)
    if (!p?.units.length) return null
    return (this.sel = { ...p, anchor: p.caret })
  }

  private walk(from: number, to: number) {
    this.lastMove = performance.now()
    if (from !== to) this.send((to < from ? LEFT : RIGHT).repeat(Math.abs(to - from)))
  }

  private moveTo(s: Selection, to: number) {
    const target = Math.max(0, Math.min(s.units.length, to))
    this.walk(s.caret, target)
    s.caret = target
    this.paint()
    this.check()
  }

  private remove(): boolean {
    const { anchor, caret } = this.sel!
    const end = Math.max(anchor, caret)
    this.walk(caret, end)
    this.send(BACKSPACE.repeat(end - Math.min(anchor, caret)))
    this.clear()
    return true
  }

  private place(s: Prompt, i: number) {
    return s.units[i] ?? s.end
  }

  private lineEdge(s: Selection, start: boolean): number {
    const { row } = this.place(s, s.caret)
    if (start) return s.units.findIndex((u) => u.row === row)
    const next = s.units.findIndex((u) => u.row > row)
    if (next === -1) return s.units.length
    // Avant le passage à la ligne, s'il y en a un.
    return /^[ \n]$/.test(s.units[next - 1].text) ? next - 1 : next
  }

  private vertical(s: Selection, by: number): number {
    const { row, col } = this.place(s, s.caret)
    if (row + by < 0) return 0
    if (row + by > s.end.row) return s.units.length
    let best = -1
    for (let i = 0; i <= s.units.length; i++) {
      const p = this.place(s, i)
      if (p.row === row + by && (best === -1 || p.col <= col)) best = i
    }
    return best === -1 ? s.units.length : best
  }

  private word(s: Selection, dir: number): number {
    const char = (i: number) => s.units[dir < 0 ? i - 1 : i]?.text
    let i = s.caret
    while (char(i) !== undefined && !isWord(char(i)!)) i += dir
    while (char(i) !== undefined && isWord(char(i)!)) i += dir
    return i
  }

  // Claude a redessiné l'écran : la sélection suit le texte, ou disparaît s'il a changé.
  private follow() {
    const s = this.sel!
    const p = readPrompt(this.term)
    // Écran en cours de dessin : la vérification suivante tranchera.
    if (!p) return this.check()
    if (!sameText(p, s)) return this.check()
    if (p.top !== s.top) {
      s.top = p.top
      this.paint()
    }
  }

  // Une fois Claude au repos, son curseur doit être là où on l'attend. Sinon on abandonne, plutôt que d'effacer à côté.
  private check() {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const s = this.sel
      if (!s) return
      if (performance.now() - this.lastOutput < 40) return this.check()
      const p = readPrompt(this.term)
      const buf = this.term.buffer.active
      const want = this.place(s, s.caret)
      const right = p && sameText(p, s) && buf.baseY + buf.cursorY === p.top + want.row && buf.cursorX === want.col
      if (right ? s.anchor === s.caret : performance.now() - this.lastMove > PATIENCE) this.clear()
      else if (!right) this.check()
    }, SETTLE)
  }

  private paint() {
    const s = this.sel!
    const a = this.place(s, Math.min(s.anchor, s.caret))
    const b = this.place(s, Math.max(s.anchor, s.caret))
    this.painting = true
    if (s.anchor === s.caret) this.term.clearSelection()
    else this.term.select(a.col, s.top + a.row, (b.row - a.row) * this.term.cols + b.col - a.col)
    this.painting = false
  }

  private forget() {
    clearTimeout(this.timer)
    this.sel = null
  }

  clear() {
    if (!this.sel) return
    this.forget()
    this.term.clearSelection()
  }
}
