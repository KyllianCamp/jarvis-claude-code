import { useEffect, useState } from 'react'
import type { Activities, Session, SessionStatus, WorktreeStatus } from '../../shared/types'
import { FindBar } from './FindBar'
import { SessionHeader } from './SessionHeader'
import { SubagentTabs, SubagentView, useSubagents } from './Subagents'
import { terminals } from './Terminal'

export type Side = 'full' | 'left' | 'right'

// Ce qui entoure le terminal d'une discussion affichée : bandeau, onglets des agents, recherche, bouton d'arrêt.
// Le terminal lui-même reste dans App : le déplacer le recréerait.
export function SessionPane(props: {
  session: Session
  side: Side
  isOpen: boolean
  activities: Activities
  status?: SessionStatus
  worktreeStatus?: WorktreeStatus
  changesShown: boolean
  finding: boolean
  onFindClose: () => void
  onFocus: () => void
  onTabs: (shown: boolean) => void
  onLeave?: () => void // retire ce côté ; Claude continue
  onHideChanges: () => void
  onRevealWorktree: (path: string) => void
  onRemoveWorktree: () => void
  onChanges: () => void
  onClose: () => void
  onReopen: () => void
  onTitle: (title: string) => void
  onAddTickets: (raw: string) => void
  onRemoveTicket: (key: string) => void
}) {
  const { session, side, isOpen, finding, onFindClose, onFocus, onTabs, onHideChanges, ...header } = props
  // Agents lancés par Claude dans la discussion : un onglet chacun.
  const [agentId, setAgentId] = useState<string | null>(null)
  const [agents, hide] = useSubagents(isOpen ? session.id : null, agentId)
  const agent = agents.find((a) => a.id === agentId)
  const show = (id: string | null) => {
    setAgentId(id)
    onHideChanges()
    if (!id) terminals.get(session.id)?.focus()
  }
  const tabs = agents.length > 0
  useEffect(() => {
    onTabs(tabs)
    return () => onTabs(false)
  }, [tabs])

  return (
    <div className={`pane ${side}` + (tabs ? ' with-tabs' : '')} onMouseDownCapture={onFocus} onFocusCapture={onFocus}>
      <SessionHeader session={session} isOpen={isOpen} {...header} />
      {tabs && <SubagentTabs agents={agents} shown={agent?.id ?? null} onShow={show} onHide={hide} />}
      {agent && <SubagentView key={agent.id} sessionId={session.id} agent={agent} onClose={() => show(null)} />}
      {finding && !agent && (
        <FindBar
          sessionId={session.id}
          onClose={() => {
            onFindClose()
            terminals.get(session.id)?.focus()
          }}
        />
      )}
      {isOpen && !agent && (
        // Dans le coin de l'encart du terminal.
        <button className="stop-btn" title="Arrêter la discussion (ferme le processus Claude)" onClick={props.onClose}>
          <span />
        </button>
      )}
    </div>
  )
}
