import type { Activities, ActivityState } from '../../shared/types'

type Shown = ActivityState | 'closed'

const LABELS: Record<Shown, string> = {
  closed: '',
  idle: 'Ouverte',
  working: 'Travaille',
  done: 'A répondu',
  approval: 'Attend votre accord',
  error: 'Erreur'
}

// Une réponse déjà vue n'appelle plus rien : la discussion est simplement ouverte.
export function shownState(id: string, activities: Activities): Shown {
  const a = activities[id]
  if (!a) return 'closed'
  return a.state === 'done' && !a.unread ? 'idle' : a.state
}

// Claude attend quelque chose de l'utilisateur.
export const needsYou = (id: string, activities: Activities) => ['done', 'approval', 'error'].includes(shownState(id, activities))

export const ActivityDot = ({ state }: { state: Shown }) => <span className={`act-dot ${state}`} aria-hidden />

export const ActivityLabel = ({ state }: { state: Shown }) => (state === 'closed' ? null : <span className={`act-label ${state}`}>{LABELS[state]}</span>)
