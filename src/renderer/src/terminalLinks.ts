import type { ILink, Terminal } from '@xterm/xterm'

// Liens du terminal : ceux que Claude balise, et les adresses écrites en simple texte.

const ADDRESS = /https?:\/\/[^\s"'`<>\\^{}|─-╿]+/g
const MAX_ROWS = 40

// Ponctuation de la phrase collée à l'adresse ; une parenthèse fermante reste si elle a été ouverte dedans.
function trimEnd(url: string): string {
  for (;;) {
    const last = url.at(-1)!
    const open = { ')': '(', ']': '[' }[last]
    if (open ? url.split(open).length >= url.split(last).length : !/[.,;:!?*_»…’]/.test(last)) return url
    url = url.slice(0, -1)
  }
}

export function terminalLinks(term: Terminal, card: HTMLElement): () => void {
  let hovered: string | null = null
  const hover = (_e: MouseEvent, url: string) => {
    hovered = url
    card.title = `${url}\nClic droit : choisir le navigateur` // la vraie destination, quel que soit le texte du lien
  }
  const leave = () => {
    hovered = null
    card.removeAttribute('title')
  }
  const activate = (e: MouseEvent, url: string) => {
    if (e.button === 0) window.open(url)
  }
  // Sans ce réglage, xterm ouvre une page vide puis y met l'adresse : macOS ne sait pas quelle application choisir.
  term.options.linkHandler = { activate, hover, leave }

  const provider = term.registerLinkProvider({
    provideLinks(row, done) {
      const buffer = term.buffer.active
      let first = row - 1
      while (first > 0 && row - first < MAX_ROWS && buffer.getLine(first)?.isWrapped) first--
      // Texte des lignes coupées par le terminal, avec la position de chaque caractère.
      let text = ''
      const at: { x: number; y: number; width: number }[] = []
      for (let y = first; y < first + MAX_ROWS; y++) {
        const line = buffer.getLine(y)
        if (!line || (y > first && !line.isWrapped)) break
        for (let x = 0; x < line.length; x++) {
          const cell = line.getCell(x)
          if (!cell || cell.getWidth() === 0) continue
          const chars = cell.getChars() || ' '
          for (let i = 0; i < chars.length; i++) at.push({ x: x + 1, y: y + 1, width: cell.getWidth() })
          text += chars
        }
      }
      const links: ILink[] = []
      for (const m of text.matchAll(ADDRESS)) {
        const url = trimEnd(m[0])
        if (!URL.canParse(url)) continue
        const start = at[m.index]
        const end = at[m.index + url.length - 1]
        if (start.y <= row && row <= end.y) {
          links.push({ text: url, range: { start: { x: start.x, y: start.y }, end: { x: end.x + end.width - 1, y: end.y } }, activate, hover, leave })
        }
      }
      done(links.length ? links : undefined)
    }
  })

  const onMenu = (e: MouseEvent) => {
    if (!hovered) return
    e.preventDefault()
    e.stopPropagation() // sinon xterm sélectionne le mot
    window.api.linkMenu(hovered)
  }
  card.addEventListener('contextmenu', onMenu, true)
  return () => {
    provider.dispose()
    card.removeEventListener('contextmenu', onMenu, true)
  }
}
