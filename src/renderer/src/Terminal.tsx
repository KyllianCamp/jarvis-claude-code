import { useEffect, useRef } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { readScreen } from './voice/screen'

// Couleurs du texte selon le thème de l'app ; le fond reste transparent (c'est la carte qui le donne).
const THEMES = {
  dark: { background: 'rgba(0,0,0,0)', foreground: '#e6e8ee', cursor: '#7c8cff', selectionBackground: '#7c8cff44' },
  light: { background: 'rgba(0,0,0,0)', foreground: '#1f2330', cursor: '#5b6cf0', selectionBackground: '#5b6cf033' }
}

// Terminaux affichés, par discussion : la conversation vocale lit leur écran.
export const terminals = new Map<string, XTerm>()

export function Terminal({ sessionId, active, theme, talking }: { sessionId: string; active: boolean; theme: 'dark' | 'light'; talking: boolean }) {
  // En conversation vocale, Jarvis pilote déjà la dictée : Commande maintenue ne doit pas s'en mêler.
  const talkingRef = useRef(talking)
  talkingRef.current = talking
  const el = useRef<HTMLDivElement>(null)
  const fit = useRef<FitAddon>()
  const xterm = useRef<XTerm>()

  useEffect(() => {
    const term = new XTerm({
      fontSize: 13,
      fontFamily: '"JetBrains Mono", "SF Mono", Menlo, monospace',
      cursorBlink: true,
      allowTransparency: true,
      theme: THEMES[theme],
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
    term.onData((d) => window.api.writePty(sessionId, d))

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
      if (e.key !== 'Meta') {
        // Cmd+C, Cmd+V… : c'est un raccourci, pas une dictée.
        if (e.type === 'keydown') stopVoice()
        return true
      }
      if (e.type === 'keyup') stopVoice()
      else if (e.type === 'keydown' && !e.repeat && !holdTimer && !repeat && !talkingRef.current) {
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
    xterm.current.options.theme = THEMES[theme]
    xterm.current.options.minimumContrastRatio = theme === 'light' ? 4.5 : 1
  }, [theme])

  useEffect(() => {
    if (active) requestAnimationFrame(() => fit.current?.fit())
  }, [active])

  return <div ref={el} className="term-card" style={{ display: active ? 'block' : 'none' }} />
}
