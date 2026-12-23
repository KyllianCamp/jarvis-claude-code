import { useEffect, useRef, useState } from 'react'
import { CloseIcon } from './icons'
import { cssHex, searches, terminals } from './Terminal'

// Recherche dans la discussion affichée : tout ce que le terminal garde en mémoire.
export function FindBar({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const [text, setText] = useState('')
  const [found, setFound] = useState({ index: -1, count: 0 })
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    input.current?.focus()
    const search = searches.get(sessionId)
    const off = search?.onDidChangeResults(({ resultIndex, resultCount }) => setFound({ index: resultIndex, count: resultCount }))
    return () => {
      off?.dispose()
      search?.clearDecorations()
      terminals.get(sessionId)?.clearSelection()
    }
  }, [sessionId])

  const go = (dir: 1 | -1, q = text, incremental = false) => {
    const search = searches.get(sessionId)
    if (!search) return
    if (!q) {
      search.clearDecorations()
      setFound({ index: -1, count: 0 })
      return
    }
    const accent = cssHex('--accent')
    const decorations = { matchOverviewRuler: accent, activeMatchColorOverviewRuler: accent, matchBorder: accent, activeMatchBackground: accent }
    // Le plus récent d'abord : on part du bas de la discussion et on remonte.
    if (dir === -1) search.findPrevious(q, { decorations, incremental })
    else search.findNext(q, { decorations, incremental })
  }

  return (
    <div className="find-bar" role="search">
      <input
        ref={input}
        value={text}
        placeholder="Chercher dans la discussion"
        aria-label="Chercher dans la discussion"
        onChange={(e) => {
          setText(e.target.value)
          go(-1, e.target.value)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go(e.shiftKey ? 1 : -1)
          if (e.key === 'Escape') onClose()
        }}
      />
      <span className="muted">{!text ? '' : found.count ? (found.index >= 0 ? `${found.index + 1} / ${found.count}` : `${found.count}`) : 'Aucun'}</span>
      <button className="icon" title="Plus ancien (Entrée)" onClick={() => go(-1)}>↑</button>
      <button className="icon" title="Plus récent (Maj + Entrée)" onClick={() => go(1)}>↓</button>
      <button className="icon" title="Fermer (Échap)" onClick={onClose}><CloseIcon /></button>
    </div>
  )
}
