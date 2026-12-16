import type { Worktree, WorktreeStatus } from '../../shared/types'

// Résumé git d'un worktree : branche, fichiers modifiés, avance/retard sur la branche de départ.
export function worktreeSummary(st: WorktreeStatus | undefined): string {
  if (!st) return ''
  if (!st.exists) return 'dossier supprimé'
  const parts: string[] = []
  if (st.changed) parts.push(`${st.changed} modif.`)
  if (st.ahead) parts.push(`↑${st.ahead}`)
  if (st.behind) parts.push(`↓${st.behind}`)
  return parts.join(' ') || 'propre'
}

export function WorktreeBadge({ wt, st }: { wt: Worktree; st?: WorktreeStatus }) {
  const branch = st?.exists ? st.branch : wt.branch
  const summary = worktreeSummary(st)
  return (
    <span className={'wt-badge' + (st && !st.exists ? ' gone' : '')} title={`${wt.path}\nBase : ${wt.base}`}>
      {' · '}{wt.repo && `${wt.repo.split('/').pop()} `}⑂ {branch}
      {summary && <span className="wt-summary"> {summary}</span>}
    </span>
  )
}
