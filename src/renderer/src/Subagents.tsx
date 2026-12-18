import { useEffect, useRef, useState } from 'react'
import type { Subagent, SubagentStep } from '../../shared/types'
import { CloseIcon } from './icons'
import { mdToHtml } from './Plans'

const EVERY = 1500
const LINGER = 10 * 60_000 // un agent terminé garde son onglet le temps de lire son résultat
const STATE: Record<Subagent['state'], string> = { working: 'Travaille', done: 'Terminé', stopped: 'Interrompu' }

// Onglets fermés par l'utilisateur, mémorisés quelques jours (un agent fini ne revient pas).
const HIDDEN_KEY = 'agentsHidden'
const KEEP = 7 * 24 * 3600_000
function readHidden(): Record<string, number> {
  try {
    const all = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '{}')
    return Object.fromEntries(Object.entries(all).filter(([, t]) => typeof t === 'number' && Date.now() - t < KEEP)) as Record<string, number>
  } catch {
    return {}
  }
}

// Agents de la discussion affichée : ceux qui tournent, ceux qui viennent de finir et celui que l'on regarde.
export function useSubagents(sessionId: string | null, shown: string | null): [Subagent[], (ids: string[]) => void] {
  const [hidden, setHidden] = useState(readHidden)
  const hide = (ids: string[]) => {
    const next = { ...readHidden(), ...Object.fromEntries(ids.map((id) => [id, Date.now()])) }
    setHidden(next)
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next))
    } catch {
      /* stockage indisponible */
    }
  }
  const [found, setFound] = useState<{ session: string | null; agents: Subagent[] }>({ session: null, agents: [] })
  useEffect(() => {
    if (!sessionId) return
    let stale = false
    let timer: ReturnType<typeof setTimeout>
    const look = async () => {
      const agents = await window.api.listSubagents(sessionId).catch(() => [])
      if (stale) return
      // Rien de neuf : ne pas redessiner l'interface.
      setFound((cur) => (cur.session === sessionId && JSON.stringify(cur.agents) === JSON.stringify(agents) ? cur : { session: sessionId, agents }))
      timer = setTimeout(look, EVERY)
    }
    look()
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [sessionId])
  if (!sessionId || found.session !== sessionId) return [[], hide]
  // Un agent qui travaille garde son onglet ; fermé, il ne revient que s'il se remet au travail.
  const visible = found.agents.filter((a) => a.state === 'working' || (!hidden[a.id] && (a.id === shown || Date.now() - a.updated < LINGER)))
  return [visible, hide]
}

export function SubagentTabs({
  agents,
  shown,
  onShow,
  onHide
}: {
  agents: Subagent[]
  shown: string | null
  onShow: (id: string | null) => void
  onHide: (ids: string[]) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Accolades nécessaires : scrollIntoView renvoie une promesse, que React prendrait pour un nettoyage.
    root.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [shown])
  const finished = agents.filter((a) => a.state !== 'working').map((a) => a.id)
  const hide = (ids: string[]) => {
    if (shown && ids.includes(shown)) onShow(null)
    onHide(ids)
  }
  return (
    <div className="agent-tabs" role="tablist" ref={root}>
      <div className={'agent-tab' + (shown ? '' : ' on')}>
        <button role="tab" aria-selected={!shown} onClick={() => onShow(null)}>
          Discussion
        </button>
      </div>
      {agents.map((a) => (
        <div key={a.id} className={'agent-tab' + (shown === a.id ? ' on' : '')}>
          <button role="tab" aria-selected={shown === a.id} title={`${a.title}\n${a.type} · ${STATE[a.state]}`} onClick={() => onShow(a.id)}>
            <span className={`act-dot ${a.state === 'working' ? 'working' : a.state === 'done' ? 'idle' : ''}`} aria-hidden />
            <span className="agent-name">{a.title}</span>
          </button>
          {a.state !== 'working' && (
            <button className="agent-close" title="Fermer cet onglet" aria-label={`Fermer l'onglet ${a.title}`} onClick={() => hide([a.id])}>
              <CloseIcon />
            </button>
          )}
        </div>
      ))}
      {finished.length > 1 && (
        <button className="agent-close-all" title="Fermer les onglets des agents qui ont fini" onClick={() => hide(finished)}>
          Fermer les terminés
        </button>
      )}
    </div>
  )
}

const Markdown = ({ text }: { text: string }) => <div className="markdown" dangerouslySetInnerHTML={{ __html: mdToHtml(text) }} />

function Step({ step, result, running }: { step: SubagentStep; result?: SubagentStep; running: boolean }) {
  if (step.kind === 'prompt') {
    return (
      <details className="step">
        <summary>Consigne reçue</summary>
        <Markdown text={step.text} />
      </details>
    )
  }
  if (step.kind === 'tool') {
    const state = result ? (result.error ? 'error' : 'idle') : running ? 'working' : ''
    return (
      <details className="step">
        <summary>
          <span className={`act-dot ${state}`} aria-hidden />
          <strong>{step.name}</strong>
          <span className="muted step-title">{step.title ?? step.text.split('\n')[0]}</span>
        </summary>
        {step.text && <pre>{step.text}</pre>}
        {result && <pre className={result.error ? 'step-error' : ''}>{result.text || '(aucune sortie)'}</pre>}
      </details>
    )
  }
  return (
    <div className={`step-text ${step.kind}`}>
      {step.kind === 'report' && <div className="step-label">Rapport final</div>}
      {step.kind === 'message' && <div className="step-label">Message reçu</div>}
      <Markdown text={step.text} />
    </div>
  )
}

// Travail d'un agent, en lecture seule, suivi en direct.
export function SubagentView({ sessionId, agent, onClose }: { sessionId: string; agent: Subagent; onClose: () => void }) {
  const [steps, setSteps] = useState<SubagentStep[] | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const follow = useRef(true) // reste en bas tant que l'utilisateur n'est pas remonté
  const offset = useRef(0)
  const reading = useRef(false)

  useEffect(() => {
    root.current?.focus()
  }, [])
  useEffect(() => {
    let stale = false
    const read = async () => {
      if (reading.current) return
      reading.current = true
      try {
        for (;;) {
          const from = offset.current
          const page = await window.api.readSubagent(sessionId, agent.id, from)
          if (stale) return
          offset.current = page.next
          setSteps((cur) => (page.restart ? page.steps : page.steps.length || !cur ? [...(cur ?? []), ...page.steps] : cur))
          if (page.next === from) return
        }
      } catch {
        if (!stale) setSteps((cur) => cur ?? [])
      } finally {
        reading.current = false
      }
    }
    read()
    // `updated` change à chaque écriture ; la minuterie couvre ce qui arrive entre deux relevés.
    const timer = agent.state === 'working' ? setInterval(read, EVERY) : undefined
    return () => {
      stale = true
      reading.current = false
      clearInterval(timer)
    }
  }, [sessionId, agent.id, agent.state, agent.updated])

  useEffect(() => {
    if (follow.current && root.current) root.current.scrollTop = root.current.scrollHeight
  }, [steps])

  const results = new Map(steps?.filter((s) => s.kind === 'result').map((s) => [s.id, s]))
  return (
    <div
      className="subagent"
      role="tabpanel"
      ref={root}
      tabIndex={-1}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      onScroll={(e) => {
        const el = e.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
      }}
    >
      <div className="subagent-head">
        <strong>{agent.title}</strong>
        <span className="muted">{agent.type} · {STATE[agent.state]} · lecture seule</span>
      </div>
      {!steps && <div className="empty">Lecture…</div>}
      {steps?.map((s, i) => s.kind !== 'result' && <Step key={i} step={s} result={s.id ? results.get(s.id) : undefined} running={agent.state === 'working'} />)}
      {agent.state === 'working' && steps && <div className="subagent-busy"><span className="act-dot working" /> Travaille…</div>}
    </div>
  )
}
