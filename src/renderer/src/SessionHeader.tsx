import { useEffect, useState, type CSSProperties } from 'react'
import type { Activities, Session, SessionStatus, WorktreeStatus } from '../../shared/types'
import { worktreeSummary } from './Worktree'
import { TICKET_EXAMPLE, ticketsOf, ticketUrl } from './tickets'
import { FILE_MANAGER, shortcut } from './platform'
import { CloseIcon } from './icons'
import { ActivityDot, ActivityLabel, shownState } from './activity'

export const contextLevel = (pct: number) => (pct >= 85 ? ' high' : pct >= 70 ? ' warn' : '')

// Bandeau de la discussion ouverte : titre modifiable, tickets Jira liés (plusieurs possibles).
export function SessionHeader({
  session,
  isOpen,
  activities,
  status,
  worktreeStatus,
  onLeave,
  onRevealWorktree,
  onRemoveWorktree,
  changesShown,
  onChanges,
  onClose,
  onReopen,
  onTitle,
  onAddTickets,
  onRemoveTicket
}: {
  session: Session
  isOpen: boolean
  activities: Activities
  status?: SessionStatus
  worktreeStatus?: WorktreeStatus
  onLeave?: () => void
  onRevealWorktree: (path: string) => void
  onRemoveWorktree: () => void
  changesShown: boolean
  onChanges: () => void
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
            <button title={`Ouvrir le dossier dans ${FILE_MANAGER}`} onClick={() => onRevealWorktree(session.worktree!.path)}>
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
          {ticketUrl(k) ? (
            <a title="Ouvrir dans Jira (clic droit : choisir le navigateur)" href={ticketUrl(k)} target="_blank">{k} ↗</a>
          ) : (
            <span>{k}</span>
          )}
          <button title="Retirer ce ticket" onClick={() => onRemoveTicket(k)}>×</button>
        </span>
      ))}
      <input
        className="sh-ticket"
        value={add}
        placeholder={`+ ticket (${TICKET_EXAMPLE})`}
        onChange={(e) => setAdd(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && add.trim()) {
            onAddTickets(add)
            setAdd('')
          }
          if (e.key === 'Escape') setAdd('')
        }}
      />
      {status && (
        <span
          className={'sh-context' + contextLevel(status.context)}
          title={
            `Contexte utilisé : environ ${status.tokens.toLocaleString('fr-FR')} jetons sur ${status.size.toLocaleString('fr-FR')}\n` +
            `Modèle : ${status.model}\nÉquivalent au tarif de l'API : ${status.cost.toLocaleString('fr-FR', { style: 'currency', currency: 'USD' })}` +
            (status.context >= 70 ? '\n\nLa discussion approche de sa limite : /compact la résume pour faire de la place.' : '')
          }
        >
          <span className="ring" style={{ '--pct': status.context } as CSSProperties} aria-hidden />
          <span className="ctx-label">Contexte </span>{Math.round(status.context)} %
        </span>
      )}
      <button className={'sh-changes' + (changesShown ? ' on' : '')} title={`Voir les fichiers modifiés et créer la pull request (${shortcut('⌘D', 'Ctrl+Maj+D')})`} onClick={onChanges}>
        Modifications
      </button>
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
      {onLeave && (
        <button className="sh-leave" title="Retirer ce côté (Claude continue)" aria-label="Retirer ce côté" onClick={onLeave}><CloseIcon /></button>
      )}
    </div>
  )
}
