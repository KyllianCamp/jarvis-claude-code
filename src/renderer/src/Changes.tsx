import { useEffect, useRef, useState } from 'react'
import type { FileChange, RepoChanges, Session } from '../../shared/types'
import { Segmented } from './motion'
import { ticketsOf } from './tickets'
import { ago } from './util'

const MAX_LINES = 4000
const MAX_UNFOLDED = 3 // au-delà, seule la branche la plus récente est dépliée
const SCOPES = [['session', 'Cette discussion'], ['all', 'Tout le dossier']] as const
// « Non commité » : ce qui a changé depuis le dernier commit, le plus récent en haut.
const MODES = [['branch', 'Toute la branche'], ['work', 'Non commité']] as const
type Mode = (typeof MODES)[number][0]
const REFRESH = 5000 // vue « Non commité » : un fichier a-t-il changé dans les dépôts affichés ?
const FULL_REFRESH = 30_000 // et relecture complète, pour les dépôts que Claude vient de commencer à modifier
const RECENT = 2 * 60_000 // fichier marqué comme tout juste modifié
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
      window.open(await window.api.pushForPullRequest(session.id, repo.id, repo.base, title.trim(), body))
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
  const [scope, setScope] = useState<'session' | 'all'>('session')
  const [folds, setFolds] = useState<Record<string, boolean>>({}) // sections ouvertes ou fermées à la main
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('changesMode') === 'work' ? 'work' : 'branch'))
  const work = mode === 'work'
  const [now, setNow] = useState(Date.now)
  const readAt = useRef(0) // dernière lecture complète
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => root.current?.focus(), [])
  // Claude vient de répondre : il a peut-être modifié des fichiers.
  useEffect(() => window.api.onClaudeEvent((id, e) => id === session.id && e.kind === 'reply' && setStamp((n) => n + 1)), [session.id])
  // Vue « Non commité » : les fichiers changent pendant qu'on regarde (Claude, l'éditeur), on suit.
  useEffect(() => {
    if (!work) return
    let busy = false
    const t = setInterval(async () => {
      if (document.hidden || busy) return
      busy = true
      setNow(Date.now())
      const moved = Date.now() - readAt.current > FULL_REFRESH || (await window.api.changesMoved(session.id).catch(() => true))
      busy = false
      if (moved) setStamp((n) => n + 1)
    }, REFRESH)
    return () => clearInterval(t)
  }, [work, session.id])
  useEffect(() => {
    let stale = false
    window.api.listChanges(session.id, bases, scope === 'all', work).then(
      (r) => {
        if (stale) return
        readAt.current = Date.now()
        setNow(Date.now())
        setRepos(r)
        setError('')
        setSel((cur) => {
          if (cur && r.some((x) => x.id === cur.repo && x.files.some((f) => f.path === cur.file))) return cur
          const first = r.find((x) => x.files.length)
          return first ? { repo: first.id, file: first.files[0].path } : null
        })
      },
      (e) => !stale && setError(message(e))
    )
    return () => {
      stale = true
    }
  }, [session.id, bases, stamp, scope, work])

  const base = repos?.find((r) => r.id === sel?.repo)?.base
  useEffect(() => {
    if (!sel || !base) return setDiff(null)
    let stale = false
    window.api.fileDiff(session.id, sel.repo, base, sel.file, work).then(
      (d) => !stale && setDiff((cur) => (cur === d ? cur : d)),
      (e) => !stale && setError(message(e))
    )
    return () => {
      stale = true
    }
  }, [sel?.repo, sel?.file, base, stamp, work])

  const reset = () => {
    setRepos(null)
    setSel(null)
    setPrFor(null)
    setError('')
  }
  const pickScope = (v: 'session' | 'all') => {
    setScope(v)
    reset()
  }
  const pickMode = (v: Mode) => {
    localStorage.setItem('changesMode', v)
    setMode(v)
    reset()
  }
  const unfolded = (r: RepoChanges, i: number) => folds[r.id] ?? (i === 0 || repos!.length <= MAX_UNFOLDED)

  const edit = (r: RepoChanges, file?: string) =>
    window.api.openInEditor(session.id, r.id, r.base, file, work).then(() => setError(''), (e) => setError(message(e)))
  const selected = repos?.find((r) => r.id === sel?.repo)
  const selectedFile = selected?.files.find((f) => f.path === sel?.file)

  const askCommit = (r: RepoChanges) => {
    // Le texte est déposé dans la zone de saisie, sans être envoyé.
    window.api.writePty(session.id, `Commite les modifications de ${r.name} sur la branche ${r.branch}, sans pousser.`)
    onClose()
  }

  return (
    <div className="changes" ref={root} tabIndex={-1} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="changes-head">
        <strong>Modifications</strong>
        <Segmented className="segmented" options={SCOPES} value={scope} onChange={pickScope} />
        <Segmented className="segmented" options={MODES} value={mode} onChange={pickMode} />
        <span className="spacer" />
        <button onClick={() => setStamp((n) => n + 1)}>Actualiser</button>
        <button onClick={onClose}>Fermer</button>
      </div>
      {error && <pre className="pr-error">{error}</pre>}
      {!repos && !error && <div className="empty">Lecture des modifications…</div>}
      {repos?.length === 0 && (
        <div className="empty">
          {work
            ? 'Tout est commité : aucune modification en cours'
            : scope === 'session'
              ? "Cette discussion n'a pas de modification à montrer"
              : 'Aucune modification, ou pas de dépôt git dans ce dossier'}
        </div>
      )}
      {!!repos?.length && (
        <div className="changes-body">
          <div className="changes-files">
            {repos.map((r, i) => (
              <section key={r.id}>
                <button className="changes-repo" aria-expanded={unfolded(r, i)} title={r.live ? `${r.branch}\n${r.path}` : `${r.branch}\nPas ouverte dans un dossier en ce moment : seuls ses commits sont montrés`} onClick={() => setFolds({ ...folds, [r.id]: !unfolded(r, i) })}>
                  <span className="fold">›</span>
                  <span className="names">
                    <strong>{r.name}</strong>
                    <span className="muted branch">⑂ {r.branch === 'HEAD' ? 'aucune branche' : r.branch}</span>
                  </span>
                  <span className="muted count">{r.files.length}</span>
                </button>
                {unfolded(r, i) && (
                <div className="changes-section">
                <div className="changes-base">
                  {work ? (
                    <span className="muted" title="Depuis le dernier commit">Le plus récent en haut</span>
                  ) : (
                  <label>
                    <span className="muted">par rapport à </span>
                    <select value={r.base} onChange={(e) => setBases({ ...bases, [r.id]: e.target.value })}>
                      {[...new Set([r.base, ...r.bases])].map((b) => <option key={b}>{b}</option>)}
                    </select>
                  </label>
                  )}
                  <button
                    title={r.live ? r.path : `Ouvre ${r.path}, qui est sur une autre branche en ce moment`}
                    onClick={() => edit(r)}
                  >
                    Ouvrir dans VS Code
                  </button>
                  {!work && (
                    <button className={prFor === r.id ? 'primary' : ''} onClick={() => setPrFor(prFor === r.id ? null : r.id)}>
                      Pull request
                    </button>
                  )}
                </div>
                {!work && prFor === r.id && (
                  <PullRequest key={`${r.id}:${r.base}:${r.commits.length}`} session={session} repo={r} canAsk={isOpen} onAskCommit={() => askCommit(r)} onDone={() => setPrFor(null)} />
                )}
                {r.files.length === 0 && (
                  <div className="muted changes-none">
                    {work && !r.live ? "Branche ouverte dans aucun dossier : rien de non commité" : work ? 'Tout est commité' : 'Aucun fichier modifié'}
                  </div>
                )}
                {r.files.map((f) => (
                  <button
                    key={f.path}
                    className={'changes-file' + (sel?.repo === r.id && sel.file === f.path ? ' selected' : '') + (f.changedAt && now - f.changedAt < RECENT ? ' recent' : '')}
                    title={`${f.path}\n${KIND[f.kind][1]}${f.changedAt ? `\nModifié ${new Date(f.changedAt).toLocaleString('fr-FR')}` : ''}\nDouble-clic : ouvrir dans VS Code`}
                    onClick={() => setSel({ repo: r.id, file: f.path })}
                    onDoubleClick={() => edit(r, f.path)}
                  >
                    <span className={`kind ${f.kind}`}>{KIND[f.kind][0]}</span>
                    <span className="file">
                      {f.path.split('/').pop()}
                      <span className="muted"> {f.path.split('/').slice(0, -1).join('/')}</span>
                    </span>
                    {f.added > 0 && <span className="plus">+{f.added}</span>}
                    {f.removed > 0 && <span className="minus">−{f.removed}</span>}
                    {f.changedAt !== undefined && <span className="muted when">{ago(f.changedAt, now)}</span>}
                  </button>
                ))}
                </div>
                )}
              </section>
            ))}
          </div>
          <div className="changes-diff">
            {selected && selectedFile && (
              <div className="diff-path">
                <span>
                  {selectedFile.path}
                  {work && <span className="muted"> · par rapport au dernier commit</span>}
                </span>
                <button
                  title={selected.live && selectedFile.kind !== 'deleted' ? 'Ouvre le projet et ce fichier, à la première ligne modifiée' : 'Cette version n\'est dans aucun dossier : VS Code montre la comparaison, en lecture seule'}
                  onClick={() => edit(selected, selectedFile.path)}
                >
                  {selected.live && selectedFile.kind !== 'deleted' ? 'Ouvrir dans VS Code' : 'Comparer dans VS Code'}
                </button>
              </div>
            )}
            {diff !== null && <Diff key={`${sel?.repo}:${sel?.file}`} text={diff} />}
          </div>
        </div>
      )}
    </div>
  )
}
