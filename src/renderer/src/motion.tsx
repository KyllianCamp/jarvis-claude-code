import { Component, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

// Animations de l'interface. Celles qui ne demandent pas de mesure sont dans styles.css.

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const spring = () => getComputedStyle(document.documentElement).getPropertyValue('--spring').trim()

// Retour au clic : l'élément s'enfonce sous le pointeur, puis revient avec un léger rebond.
// Fait ici plutôt qu'avec :active, qui ne se voit pas lors d'un clic bref.
export function setupPress() {
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || reduced()) return
    const el = (e.target as Element).closest?.<HTMLElement>('button, .item, .result, .other-wt, .rail-item, .widget, summary')
    if (!el || el.matches(':disabled')) return
    // Une grande surface s'enfonce moins qu'un petit bouton : le déplacement des bords reste comparable.
    const scale = String(Math.max(0.88, 1 - 5 / Math.max(el.offsetWidth, 1)))
    const down = el.animate({ scale: ['1', scale] }, { duration: 90, easing: 'ease-out', fill: 'forwards' })
    const up = () => {
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      down.finished.then(
        () => {
          el.animate({ scale: [scale, '1'] }, { duration: 450, easing: spring() })
          down.cancel()
        },
        () => undefined
      )
    }
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  })
}

// Choix exclusif dont la pastille glisse d'un bouton à l'autre. Le bord qui avance part plus vite que celui qui
// suit (voir .thumb) : la pastille s'étire puis se resserre, comme une goutte.
export function Segmented<T extends string>({ className, options, value, onChange }: {
  className: string
  options: readonly (readonly [T, string])[]
  value: T
  onChange: (v: T) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLSpanElement>(null)
  const last = useRef<number | null>(null)

  useLayoutEffect(() => {
    const place = (animate: boolean) => {
      const on = root.current?.querySelector<HTMLElement>('.on')
      const t = thumb.current
      if (!on || !t || !on.offsetWidth) return
      t.dataset.move = !animate || last.current === null ? 'none' : on.offsetLeft >= last.current ? 'right' : 'left'
      last.current = on.offsetLeft
      // Mesure au dixième de pixel, ramenée à l'échelle 1 si le panneau est en train de s'ouvrir.
      const box = root.current!.getBoundingClientRect()
      const b = on.getBoundingClientRect()
      const k = root.current!.offsetWidth / box.width
      t.style.left = `${(b.left - box.left) * k}px`
      t.style.right = `${(box.right - b.right) * k}px`
    }
    place(true)
    const ro = new ResizeObserver(() => {
      // Le premier appel suit l'abonnement : il ne doit pas interrompre le glissement en cours.
      if (size !== root.current?.clientWidth) place(false)
      size = root.current?.clientWidth
    })
    let size = root.current?.clientWidth
    ro.observe(root.current!)
    return () => ro.disconnect()
  }, [value])

  return (
    <div className={className} ref={root}>
      <span className="thumb" ref={thumb} />
      {options.map(([id, label]) => (
        <button key={id} className={value === id ? 'on' : ''} aria-pressed={value === id} title={label} onClick={() => onChange(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}

// Garde un panneau affiché le temps de son animation de sortie (classe « leaving »).
export function Presence({ show, children }: { show: boolean; children: ReactNode }) {
  const [present, setPresent] = useState(show)
  const last = useRef(children)
  if (show) last.current = children
  useEffect(() => {
    if (show) return setPresent(true)
    const t = setTimeout(() => setPresent(false), reduced() ? 0 : 170)
    return () => clearTimeout(t)
  }, [show])
  if (!show && !present) return null
  // « inert » n'est pas encore connu des types de React 18.
  const inert = show ? {} : { inert: '' }
  return <div className={'presence' + (show ? '' : ' leaving')} {...inert}>{last.current}</div>
}

// Liste dont les lignes glissent vers leur nouvelle place, et où les nouvelles apparaissent en fondu.
export class AnimatedList extends Component<{ className: string; children: ReactNode }> {
  private el: HTMLDivElement | null = null
  getSnapshotBeforeUpdate() {
    return new Map([...(this.el?.children ?? [])].map((c) => [c, (c as HTMLElement).offsetTop]))
  }
  componentDidUpdate(_p: unknown, _s: unknown, before: Map<Element, number>) {
    if (reduced()) return
    for (const c of (this.el?.children ?? []) as Iterable<HTMLElement>) {
      const top = before.get(c)
      if (top === undefined) c.animate({ opacity: [0, 1], scale: ['.96', '1'] }, { duration: 260, easing: 'ease-out' })
      else if (top !== c.offsetTop) c.animate({ translate: [`0 ${top - c.offsetTop}px`, '0 0'] }, { duration: 420, easing: spring() })
    }
  }
  render() {
    return <div className={this.props.className} ref={(el) => void (this.el = el)}>{this.props.children}</div>
  }
}

// Applique un changement de disposition en faisant glisser les colonnes : elles prennent leur largeur finale
// tout de suite, pour ne redimensionner les terminaux qu'une fois.
export function slideColumns(selector: string, change: () => void) {
  const els = [...document.querySelectorAll<HTMLElement>(selector)]
  const before = els.map((e) => e.offsetLeft)
  flushSync(change)
  if (reduced()) return
  els.forEach((e, i) => {
    const dx = before[i] - e.offsetLeft
    if (dx) e.animate({ translate: [`${dx}px 0`, '0 0'] }, { duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)' })
  })
}
