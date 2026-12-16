import { useEffect, useState } from 'react'
import type { Activities, Session, WorktreeStatus } from '../../shared/types'
import { worktreeSummary } from './Worktree'
import { openTicket, ticketsOf } from './tickets'
import { MicIcon } from './VoiceBar'
import { ActivityDot, ActivityLabel, shownState } from './activity'

// Bandeau de la discussion ouverte : titre modifiable, tickets Jira liés (plusieurs possibles).
export function SessionHeader({
  session,
  isOpen,
  activities,
  worktreeStatus,
  onRevealWorktree,
  onRemoveWorktree,
  changesShown,
  onChanges,
  talking,
  onTalk,
  onClose,
  onReopen,
  onTitle,
  onAddTickets,
  onRemoveTicket
}: {
  session: Session
  isOpen: boolean
  activities: Activities
  worktreeStatus?: WorktreeStatus
  onRevealWorktree: (path: string) => void
  onRemoveWorktree: () => void
  changesShown: boolean
  onChanges: () => void
  talking: boolean // conversation vocale en cours
  onTalk: () => void
  onClose: () => void
  onReopen: () => void
  onTitle: (title: string) => void
  onAddTickets: (raw: string) => void
  onRemoveTicket: (key: string) => void
}) {
  const [title, setTitle] = useState(session.title)
  const [add, setAdd] = useState('')
  const keys = ticketsOf(session)

  // Suit les changements venus de l'extérieur (titre automatique) et le changement de discussion.
  useEffect(() => setTitle(session.title), [session.id, session.title])
  useEffect(() => setAdd(''), [session.id])

  const commitTitle = () => {
    const t = title.trim()
    // Valider sans rien changer laisse le titre automatique actif.
    if (t && t !== session.title) onTitle(t)
    else setTitle(session.title)
  }

  return (
    <div className="session-header">
      <input
        className="sh-title"
        value={title}
        placeholder="Titre de la discussion"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setTitle(session.title)
            e.currentTarget.blur()
          }
        }}
      />
      {session.worktree && (
        <span
          className={'chip wt-chip' + (worktreeStatus && !worktreeStatus.exists ? ' missing' : '')}
          title={`Worktree : ${session.worktree.path}\nBase : ${session.worktree.base}`}
        >
          <span>
            {session.worktree.repo && `${session.worktree.repo.split('/').pop()} `}⑂ {worktreeStatus?.exists ? worktreeStatus.branch : session.worktree.branch}
            <span className="muted"> {worktreeSummary(worktreeStatus)}</span>
          </span>
          {worktreeStatus?.exists !== false && (
            <button title="Ouvrir le dossier dans le Finder" onClick={() => onRevealWorktree(session.worktree!.path)}>
              ↗
            </button>
          )}
          <button title="Copier le chemin du worktree" onClick={() => navigator.clipboard.writeText(session.worktree!.path)}>
            ⧉
          </button>
          {worktreeStatus?.exists !== false && (
            <button title="Supprimer le dossier du worktree (la branche est conservée)" onClick={onRemoveWorktree}>
              ×
            </button>
          )}
        </span>
      )}
      {keys.map((k) => (
        <span key={k} className="chip">
          <a title="Ouvrir dans Jira" onClick={() => openTicket(k)}>{k} ↗</a>
          <button title="Retirer ce ticket" onClick={() => onRemoveTicket(k)}>×</button>
        </span>
      ))}
      <input
        className="sh-ticket"
        value={add}
        placeholder="+ ticket (ABC-123)"
        onChange={(e) => setAdd(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && add.trim()) {
            onAddTickets(add)
            setAdd('')
          }
          if (e.key === 'Escape') setAdd('')
        }}
      />
      <button className={'sh-changes' + (changesShown ? ' on' : '')} title="Voir les fichiers modifiés et créer la pull request (⌘D)" onClick={onChanges}>
        Modifications
      </button>
      {isOpen && (
        <button
          className={'sh-talk' + (talking ? ' on' : '')}
          title={talking ? 'Terminer la conversation vocale' : 'Parler avec Claude : vous dictez, il répond à voix haute'}
          onClick={onTalk}
        >
          <MicIcon />
          {talking ? 'Terminer' : 'Parler'}
        </button>
      )}
      {isOpen ? (
        <button className="sh-open on" title="Fermer : arrête le processus Claude" onClick={onClose}>
          <ActivityDot state={shownState(session.id, activities)} />
          <ActivityLabel state={shownState(session.id, activities)} />
        </button>
      ) : (
        <button className="sh-open" title="Relancer Claude sur cette discussion" onClick={onReopen}>
          Fermée · Rouvrir
        </button>
      )}
    </div>
  )
}
