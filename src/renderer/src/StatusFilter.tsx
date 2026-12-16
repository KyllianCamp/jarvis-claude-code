import { useEffect, useRef, useState } from 'react'
import { STATUSES } from '../../shared/types'

// Menu à cases à cocher : plusieurs états à la fois ; aucune case cochée = tous les états.
export function StatusFilter({
  value,
  onChange
}: {
  value: string[]
  onChange: (v: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])
  const label =
    value.length === 0
      ? 'Tous les états'
      : value.length === 1
        ? STATUSES.find((s) => s.id === value[0])?.label ?? '1 état'
        : `${value.length} états`

  return (
    <div className="status-filter" ref={ref}>
      <button className="status-filter-btn" onClick={() => setOpen(!open)}>
        <span>{label}</span>
        <span className="muted">▾</span>
      </button>
      {open && (
        <div className="status-filter-menu">
          {STATUSES.map((s) => (
            <label key={s.id}>
              <input type="checkbox" checked={value.includes(s.id)} onChange={() => toggle(s.id)} />
              <span className="dot" style={{ background: s.color }} />
              {s.label}
            </label>
          ))}
          {value.length > 0 && (
            <button className="status-filter-clear" onClick={() => onChange([])}>
              Tout afficher
            </button>
          )}
        </div>
      )}
    </div>
  )
}
