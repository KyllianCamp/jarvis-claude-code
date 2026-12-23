import { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { PromptSelection } from './promptSelection'
import { readScreen } from './screen'
import { terminalLinks } from './terminalLinks'
import { MAC } from './platform'
import type { Palette } from './Settings'
import type { Side } from './SessionPane'

// Couleurs du terminal, tirées de la feuille de style ; le fond reste transparent (c'est la carte qui le donne).
// xterm ne comprend que les couleurs hexadécimales : un pixel dessiné fait la conversion.
export function cssHex(name: string, alpha = '') {
  const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  ctx.fillRect(0, 0, 1, 1)
  return '#' + [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('') + alpha
}
const colors = () => ({ background: 'rgba(0,0,0,0)', foreground: cssHex('--text'), cursor: cssHex('--accent'), selectionBackground: cssHex('--fill', '4d') })

// Chemin déposé dans le terminal : caractères spéciaux protégés, comme le fait Terminal.app.
export const escapePath = (p: string) => p.replace(/[^\p{L}\p{N}\p{M}_@%+=:,./-]/gu, '\\$&')

// Terminaux affichés, par discussion, pour leur rendre le clavier.
export const terminals = new Map<string, XTerm>()
export const searches = new Map<string, SearchAddon>()
const HISTORY = 10_000 // lignes gardées par discussion

export function Terminal({ sessionId, active, side, focused, tabs, onFocus, theme, palette }: {
  sessionId: string
  active: boolean // à l'écran
  side: Side
  focused: boolean // a le clavier, quand deux discussions sont côte à côte
  tabs: boolean // onglets d'agents au-dessus
  onFocus: () => void
  theme: 'dark' | 'light'
  palette: Palette
}) {
  // Rouverte en arrière-plan : invisible mais mesurée une fois, pour lancer Claude à la bonne largeur.
  const [measured, setMeasured] = useState(false)
  const el = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon>()
  const xterm = useRef<XTerm>()

  useEffect(() => {
    const term = new XTerm({
      fontSize: 13,
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      cursorBlink: true,
      allowTransparency: true,
      allowProposedApi: true, // surlignage des résultats de recherche
      scrollback: HISTORY,
      theme: colors(),
      minimumContrastRatio: theme === 'light' ? 4.5 : 1
    })
    xterm.current = term
    terminals.set(sessionId, term)
    const fitAddon = new FitAddon()
    fit.current = fitAddon
    term.loadAddon(fitAddon)
    const search = new SearchAddon()
    term.loadAddon(search)
    searches.set(sessionId, search)
    term.open(el.current!)
    fitAddon.fit()

    const offData = window.api.onPtyData((id, d) => id === sessionId && term.write(d))
    const offExit = window.api.onPtyExit((id) => id === sessionId && term.write('\r\n[processus terminé]\r\n'))
    const selection = new PromptSelection(term, (d) => window.api.writePty(sessionId, d))
    // Affichage rechargé : l'écran est rejoué, sans renvoyer à Claude les réponses du terminal aux questions déjà posées.
    let replaying = false
    const offReplay = window.api.onPtyReplay((id, d) => {
      if (id !== sessionId) return
      replaying = true
      term.reset()
      term.write(d, () => (replaying = false))
    })
    term.onData((d) => replaying || selection.input(d) || window.api.writePty(sessionId, d))
    // « Copier » et « Couper » du menu : le texte de la saisie, sans les retraits de l'affichage.
    const onCopy = (e: ClipboardEvent) => {
      if (!(e.type === 'cut' ? selection.cut() : selection.copy())) return
      e.preventDefault()
      e.stopPropagation()
    }
    const card = el.current!
    // Fichier glissé dans la discussion : son chemin est ajouté à la saisie (Claude ouvre ainsi les images).
    const onDrag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      card.classList.add('dropping')
    }
    const onLeave = (e: DragEvent) => !card.contains(e.relatedTarget as Node | null) && card.classList.remove('dropping')
    const onDrop = (e: DragEvent) => {
      card.classList.remove('dropping')
      if (!e.dataTransfer?.files.length) return
      e.preventDefault()
      const paths = [...e.dataTransfer.files].map((f) => window.api.pathOf(f)).filter((p) => p && !/[\x00-\x1f\x7f]/.test(p))
      if (paths.length) term.paste(paths.map(escapePath).join(' ') + ' ')
      term.focus()
    }
    card.addEventListener('dragover', onDrag)
    card.addEventListener('dragleave', onLeave)
    card.addEventListener('drop', onDrop)
    const offLinks = terminalLinks(term, card)
    card.addEventListener('copy', onCopy, true)
    card.addEventListener('cut', onCopy, true)

    // Interruption (Échap, Ctrl+C) ou réponse à une autorisation : l'écran dit ce que fait Claude ensuite.
    let checkTimer: ReturnType<typeof setTimeout> | undefined
    const checkScreen = (delay: number) => {
      clearTimeout(checkTimer)
      checkTimer = setTimeout(() => {
        const screen = readScreen(term)
        if (screen) window.api.reportScreen(sessionId, screen.busy)
      }, delay)
    }
    term.onKey(({ key }) => /^[\x1b\x03\r1-9yn]$/.test(key) && checkScreen(900))
    const offEvent = window.api.onClaudeEvent((id, e) => id === sessionId && e.kind === 'permission' && checkScreen(1200))

    // Dictée /voice : Commande maintenue seule simule Espace maintenu (Claude Code détecte l'appui long
    // via la répétition de touche, et un terminal ne reçoit jamais une touche modificatrice seule).
    let holdTimer: ReturnType<typeof setTimeout> | undefined
    let repeat: ReturnType<typeof setInterval> | undefined
    const stopVoice = () => {
      clearTimeout(holdTimer)
      clearInterval(repeat)
      holdTimer = repeat = undefined
    }
    term.attachCustomKeyEventHandler((e) => {
      if (selection.key(e)) {
        e.preventDefault()
        stopVoice()
        return false
      }
      // Hors macOS : Ctrl+Maj+C et Ctrl+Maj+V copient et collent (Ctrl+C et Ctrl+V restent au terminal).
      if (!MAC && e.type === 'keydown' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && /^[cv]$/i.test(e.key)) {
        e.preventDefault()
        if (e.key.toLowerCase() === 'c') {
          if (term.hasSelection()) navigator.clipboard.writeText(term.getSelection()).catch(() => {})
        } else window.api.readClipboard().then((t) => t && term.paste(t))
        return false
      }
      // La dictée par la touche Commande n'existe que sur macOS (ailleurs, Meta est la touche du système).
      if (!MAC) return true
      if (e.key !== 'Meta') {
        // Cmd+C, Cmd+V… : c'est un raccourci, pas une dictée.
        if (e.type === 'keydown') stopVoice()
        return true
      }
      if (e.type === 'keyup') stopVoice()
      else if (e.type === 'keydown' && !e.repeat && !e.shiftKey && !selection.active && !holdTimer && !repeat) {
        holdTimer = setTimeout(() => {
          holdTimer = undefined
          repeat = setInterval(() => window.api.writePty(sessionId, ' '), 40)
        }, 250)
      }
      return true
    })
    // Cmd+Tab : la fenêtre perd le focus avant de recevoir le relâchement.
    window.addEventListener('blur', stopVoice)
    term.onResize(({ cols, rows }) => window.api.resizePty(sessionId, cols, rows))
    window.api.openPty(sessionId, term.cols, term.rows)
    setMeasured(true)

    const ro = new ResizeObserver(() => el.current?.offsetParent && fitAddon.fit())
    ro.observe(el.current!)

    return () => {
      ro.disconnect()
      stopVoice()
      selection.dispose()
      offLinks()
      card.removeEventListener('copy', onCopy, true)
      card.removeEventListener('cut', onCopy, true)
      clearTimeout(checkTimer)
      offEvent()
      window.removeEventListener('blur', stopVoice)
      offData()
      offReplay()
      offExit()
      card.removeEventListener('dragover', onDrag)
      card.removeEventListener('dragleave', onLeave)
      card.removeEventListener('drop', onDrop)
      if (terminals.get(sessionId) === term) terminals.delete(sessionId)
      if (searches.get(sessionId) === search) searches.delete(sessionId)
      term.dispose()
    }
  }, [sessionId])

  useEffect(() => {
    if (!xterm.current) return
    xterm.current.options.theme = colors()
    xterm.current.options.minimumContrastRatio = theme === 'light' ? 4.5 : 1
  }, [theme, palette])

  useEffect(() => {
    if (active) requestAnimationFrame(() => fit.current?.fit())
  }, [active, side])

  return (
    <div
      ref={el}
      className={`term-card ${side}` + (focused ? ' focused' : '') + (tabs ? ' with-tabs' : '')}
      style={{ display: active || !measured ? 'block' : 'none', visibility: active ? undefined : 'hidden' }}
      onMouseDownCapture={onFocus}
      onFocusCapture={onFocus}
    />
  )
}
