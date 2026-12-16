import { useEffect, useRef, useState } from 'react'
import type { FileChange, RepoChanges, Session } from '../../shared/types'
import { ticketsOf } from './tickets'

const MAX_LINES = 4000
const KIND: Record<FileChange['kind'], [string, string]> = {
  added: ['A', 'Ajouté'],
  modified: ['M', 'Modifié'],
  deleted: ['S', 'Supprimé'],
  untracked: ['N', 'Nouveau, pas encore suivi par git']
}
const message = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function Diff({ text }: { text: string }) {
  if (/^Binary files /m.test(text)) return <div className="empty">Fichier binaire</div>
  const start = text.indexOf('\n@@')
  if (start === -1) return <div className="empty">Aucune différence de contenu</div>
  const lines = text.slice(start + 1).split('\n')
  return (
    <div className="diff">
      {lines.slice(0, MAX_LINES).map((l, i) => (
        <div key={i} className={l.startsWith('@@') ? 'hunk' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : ''}>
          {l || ' '}
        </div>
      ))}
      {lines.length > MAX_LINES && <div className="hunk">… suite non affichée</div>}
    </div>
  )
}

function PullRequest({ session, repo, canAsk, onAskCommit, onDone }: {
  session: Session
  repo: RepoChanges
  canAsk: boolean // Claude est ouvert : on peut lui demander de committer
  onAskCommit: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState(() => {
    const key = ticketsOf(session)[0]
    return key && !session.title.includes(key) ? `${key} ${session.title}` : session.title
  })
  const [body, setBody] = useState(() => repo.commits.map((c) => `- ${c}`).join('\n'))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const blocked = !repo.web
    ? "Ce dépôt n'a pas d'adresse « origin »."
    : repo.branch === 'HEAD' || repo.branch === repo.base
      ? `Le dépôt est sur ${repo.branch === 'HEAD' ? 'aucune branche' : `« ${repo.branch} »`} : une pull request demande une branche à part.`
      : !repo.commits.length
        ? "Aucun commit à proposer pour l'instant."
        : ''

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      window.open(await window.api.pushForPullRequest(session.id, repo.path, repo.base, title.trim(), body))
      onDone()
    } catch (e) {
      setError(message(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="pr-form">
      {repo.uncommitted > 0 && (
        <div className="pr-warning">
          <span>{repo.uncommitted} fichier(s) non commité(s) : ils ne feront pas partie de la pull request.</span>
          {canAsk && <button onClick={onAskCommit}>Demander à Claude de committer</button>}
        </div>
      )}
      {blocked ? (
        <div className="muted">{blocked}</div>
      ) : (
        <>
          <input value={title} placeholder="Titre" aria-label="Titre de la pull request" onChange={(e) => setTitle(e.target.value)} />
          <textarea value={body} rows={5} placeholder="Description" aria-label="Description" onChange={(e) => setBody(e.target.value)} />
          {error && <pre className="pr-error">{error}</pre>}
          <div className="pr-actions">
            <span className="muted">
              Envoie {repo.commits.length} commit(s) de « {repo.branch} » vers {new URL(repo.web!).host}, puis ouvre la page de création. Vous validez sur le site.
            </span>
            <button className="primary" disabled={busy || !title.trim()} onClick={submit}>
              {busy ? 'Envoi…' : 'Envoyer et continuer'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

// Modifications d'une discussion : fichiers changés par rapport à la branche de base, différences et pull request.
export function Changes({ session, isOpen, onClose }: { session: Session; isOpen: boolean; onClose: () => void }) {
  const [repos, setRepos] = useState<RepoChanges[] | null>(null)
  const [error, setError] = useState('')
  const [bases, setBases] = useState<Record<string, string>>({})
  const [sel, setSel] = useState<{ repo: string; file: string } | null>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [prFor, setPrFor] = useState<string | null>(null)
  const [stamp, setStamp] = useState(0) // incrémenté pour actualiser
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => root.current?.focus(), [])
  // Claude vient de répondre : il a peut-être modifié des fichiers.
  useEffect(() => window.api.onClaudeEvent((id, e) => id === session.id && e.kind === 'reply' && setStamp((n) => n + 1)), [session.id])
  useEffect(() => {
    let stale = false
    window.api.listChanges(session.id, bases).then(
      (r) => {
        if (stale) return
        setRepos(r)
        setError('')
        setSel((cur) => {
          if (cur && r.some((x) => x.path === cur.repo && x.files.some((f) => f.path === cur.file))) return cur
          const first = r.find((x) => x.files.length)
          return first ? { repo: first.path, file: first.files[0].path } : null
        })
      },
      (e) => !stale && setError(message(e))
    )
    return () => {
      stale = true
    }
  }, [session.id, bases, stamp])

  const base = repos?.find((r) => r.path === sel?.repo)?.base
  useEffect(() => {
    if (!sel || !base) return setDiff(null)
    let stale = false
    window.api.fileDiff(session.id, sel.repo, base, sel.file).then(
      (d) => !stale && setDiff(d),
      (e) => !stale && setError(message(e))
    )
    return () => {
      stale = true
    }
  }, [sel?.repo, sel?.file, base, stamp])

  const askCommit = (r: RepoChanges) => {
    // Le texte est déposé dans la zone de saisie, sans être envoyé.
    window.api.writePty(session.id, `Commite les modifications de ${r.name} sur la branche ${r.branch}, sans pousser.`)
    onClose()
  }

  return (
    <div className="changes" ref={root} tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="changes-head">
        <strong>Modifications</strong>
        {!session.worktree && <span className="muted">Celles de tout le dossier du projet, quelle que soit la discussion</span>}
        <span className="spacer" />
        <button onClick={() => setStamp((n) => n + 1)}>Actualiser</button>
        <button onClick={onClose}>Fermer</button>
      </div>
      {error && <pre className="pr-error">{error}</pre>}
      {!repos && !error && <div className="empty">Lecture des modifications…</div>}
      {repos?.length === 0 && <div className="empty">Aucune modification, ou pas de dépôt git dans ce dossier</div>}
      {!!repos?.length && (
        <div className="changes-body">
          <div className="changes-files">
            {repos.map((r) => (
              <section key={r.path}>
                <div className="changes-repo">
                  <strong>{r.name}</strong>
                  <span className="muted" title={r.branch}>⑂ {r.branch}</span>
                </div>
                <div className="changes-base">
                  <label>
                    <span className="muted">par rapport à </span>
                    <select value={r.base} onChange={(e) => setBases({ ...bases, [r.path]: e.target.value })}>
                      {[...new Set([r.base, ...r.bases])].map((b) => <option key={b}>{b}</option>)}
                    </select>
                  </label>
                  <button className={prFor === r.path ? 'primary' : ''} onClick={() => setPrFor(prFor === r.path ? null : r.path)}>
                    Pull request
                  </button>
                </div>
                {prFor === r.path && (
                  <PullRequest key={`${r.path}:${r.base}:${r.commits.length}`} session={session} repo={r} canAsk={isOpen} onAskCommit={() => askCommit(r)} onDone={() => setPrFor(null)} />
                )}
                {r.files.length === 0 && <div className="muted changes-none">Aucun fichier modifié</div>}
                {r.files.map((f) => (
                  <button
                    key={f.path}
                    className={'changes-file' + (sel?.repo === r.path && sel.file === f.path ? ' selected' : '')}
                    title={`${f.path}\n${KIND[f.kind][1]}`}
                    onClick={() => setSel({ repo: r.path, file: f.path })}
                  >
                    <span className={`kind ${f.kind}`}>{KIND[f.kind][0]}</span>
                    <span className="file">
                      {f.path.split('/').pop()}
                      <span className="muted"> {f.path.split('/').slice(0, -1).join('/')}</span>
                    </span>
                    {f.added > 0 && <span className="plus">+{f.added}</span>}
                    {f.removed > 0 && <span className="minus">−{f.removed}</span>}
                  </button>
                ))}
              </section>
            ))}
          </div>
          <div className="changes-diff">
            {sel && <div className="diff-path">{sel.file}</div>}
            {diff !== null && <Diff key={sel?.file} text={diff} />}
          </div>
        </div>
      )}
    </div>
  )
}
