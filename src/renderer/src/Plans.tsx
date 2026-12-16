import { useEffect, useState } from 'react'
import { marked } from 'marked'
import type { PlanInfo } from '../../shared/types'
import { ago } from './util'

// Le contenu des plans est du texte quelconque : le HTML brut qu'il pourrait contenir est affiché tel quel, pas interprété.
const escape = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
marked.use({ renderer: { html: ({ text }) => escape(text) } })

// Markdown -> HTML avec le même réglage que les plans (HTML brut échappé).
export const mdToHtml = (md: string) => marked.parse(md, { async: false }) as string

export function PlansList({
  plans,
  selected,
  onSelect
}: {
  plans: PlanInfo[]
  selected: string | null
  onSelect: (file: string) => void
}) {
  const now = Date.now()
  if (!plans.length) return <div className="empty">Aucun plan dans ~/.claude/plans</div>
  return (
    <div className="session-list">
      {plans.map((p) => (
        <div key={p.file} className={'item session' + (p.file === selected ? ' selected' : '')} onClick={() => onSelect(p.file)}>
          <div className="title-wrap">
            <span className="title">{p.title}</span>
            <div className="ago">{ago(p.mtime, now)}</div>
          </div>
        </div>
      ))}
    </div>
  )
}

export function PlanView({ file }: { file: string | null }) {
  const [html, setHtml] = useState('')
  useEffect(() => {
    if (!file) return setHtml('')
    window.api.readPlan(file).then((md) => setHtml(marked.parse(md, { async: false }) as string))
  }, [file])

  if (!file) return <div className="empty">Sélectionnez un plan</div>
  return <div className="plan-view markdown" dangerouslySetInnerHTML={{ __html: html }} />
}
