import { useEffect, useState } from 'react'
import type { Limits, LimitWindow } from '../../shared/types'

const resetIn = (w: LimitWindow, now: number) => {
  const m = Math.max(0, Math.round((w.resetsAt * 1000 - now) / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)} j ${Math.floor((m % 1440) / 60)} h`
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`
  return `${m} min`
}

export function LimitsWidget() {
  const [limits, setLimits] = useState<Limits | null>(null)
  const [now, setNow] = useState(Date.now())
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('limits-collapsed') === '1')
  const toggle = () => {
    setCollapsed(!collapsed)
    localStorage.setItem('limits-collapsed', collapsed ? '0' : '1')
  }

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return
      setNow(Date.now())
      window.api.getLimits().then(setLimits)
    }
    tick()
    const t = setInterval(tick, 15_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  const row = (label: string, w: LimitWindow | null | undefined) => {
    const pct = w?.pct ?? 0
    return (
      <div className="limit">
        <div className="limit-line">
          <span>{label}</span>
          <strong>{w ? `${pct.toFixed(0)} %` : '—'}</strong>
        </div>
        <div className="bar">
          <div style={{ width: pct + '%', background: pct > 90 ? '#ef4444' : pct > 70 ? '#ea580c' : undefined }} />
        </div>
        <div className="muted">
          {!w ? 'En attente d\'une réponse de Claude' : w.resetsAt ? `Réinitialisation dans ${resetIn(w, now)}` : 'Fenêtre réinitialisée'}
        </div>
      </div>
    )
  }

  const short = (w: LimitWindow | null | undefined) => (w ? `${w.pct.toFixed(0)} %` : '—')

  if (collapsed)
    return (
      <div key="reduit" className="widget collapsed" onClick={toggle} title="Afficher les limites">
        <span>5 h <strong>{short(limits?.fiveHour)}</strong></span>
        <span>7 j <strong>{short(limits?.sevenDay)}</strong></span>
        <span className="muted">▴</span>
      </div>
    )

  return (
    <div key="complet" className="widget" onClick={toggle} title="Cliquer pour réduire">
      {row('Session (5 h)', limits?.fiveHour)}
      {row('Semaine (7 j)', limits?.sevenDay)}
    </div>
  )
}
