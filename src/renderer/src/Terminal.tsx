import { useEffect, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { PromptSelection } from './promptSelection'
import { readScreen } from './screen'
import { terminalLinks } from './terminalLinks'
import { MAC } from './platform'
import type { Palette } from './Settings'

// Couleurs du terminal, tirées de la feuille de style ; le fond reste transparent (c'est la carte qui le donne).
// xterm ne comprend que les couleurs hexadécimales : un pixel dessiné fait la conversion.
function colors() {
  const style = getComputedStyle(document.documentElement)
  const ctx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
  const hex = (name: string, alpha = '') => {
    ctx.fillStyle = style.getPropertyValue(name).trim()
    ctx.fillRect(0, 0, 1, 1)
    return '#' + [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('') + alpha
  }
  return { background: 'rgba(0,0,0,0)', foreground: hex('--text'), cursor: hex('--accent'), selectionBackground: hex('--fill', '4d') }
}

// Terminaux affichés, par discussion, pour leur rendre le clavier.
export const terminals = new Map<string, XTerm>()

export function Terminal({ sessionId, active, theme, palette }: { sessionId: string; active: boolean; theme: 'dark' | 'light'; palette: Palette }) {
  const el = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon>()
  const xterm = useRef<XTerm>()

  useEffect(() => {
    const term = new XTerm({
      fontSize: 13,
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      cursorBlink: true,
      allowTransparency: true,
      theme: colors(),
      minimumContrastRatio: theme === 'light' ? 4.5 : 1
    })
    xterm.current = term
    terminals.set(sessionId, term)
    const fitAddon = new FitAddon()
    fit.current = fitAddon
    term.loadAddon(fitAddon)
    term.open(el.current!)
    fitAddon.fit()

    const offData = window.api.onPtyData((id, d) => id === sessionId && term.write(d))
    const offExit = window.api.onPtyExit((id) => id === sessionId && term.write('\r\n[processus terminé]\r\n'))
    const selection = new PromptSelection(term, (d) => window.api.writePty(sessionId, d))
    term.onData((d) => selection.input(d) || window.api.writePty(sessionId, d))
    // « Copier » et « Couper » du menu : le texte de la saisie, sans les retraits de l'affichage.
    const onCopy = (e: ClipboardEvent) => {
      if (!(e.type === 'cut' ? selection.cut() : selection.copy())) return
      e.preventDefault()
      e.stopPropagation()
    }
    const card = el.current!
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
      offExit()
      if (terminals.get(sessionId) === term) terminals.delete(sessionId)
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
  }, [active])

  return <div ref={el} className="term-card" style={{ display: active ? 'block' : 'none' }} />
}
