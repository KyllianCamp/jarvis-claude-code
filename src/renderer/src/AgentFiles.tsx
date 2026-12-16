import { useEffect, useState } from 'react'
import type { AgentGroup } from '../../shared/types'
import { ago } from './util'
import { mdToHtml } from './Plans'

// Modifications non enregistrées du fichier ouvert : consulté avant de changer de fichier ou d'onglet.
let dirty = false
export const confirmLeaveAgentFile = () => !dirty || confirm('Modifications non enregistrées. Continuer sans enregistrer ?')

export function AgentFilesList({
  groups,
  selected,
  onSelect
}: {
  groups: AgentGroup[]
  selected: string | null
  onSelect: (path: string) => void
}) {
  const now = Date.now()
  if (!groups.some((g) => g.files.length)) return <div className="empty">Aucun fichier d'agent trouvé</div>
  return (
    <div className="session-list">
      {groups.map((g) => (
        <div key={g.id}>
          <div className="group-title">{g.label}</div>
          {g.files.map((f) => (
            <div
              key={f.path}
              className={'item session' + (f.path === selected ? ' selected' : '')}
              onClick={() => confirmLeaveAgentFile() && onSelect(f.path)}
            >
              <div className="title-wrap">
                <span className="title">{f.name}</span>
                <div className="ago">
                  {f.where} · {ago(f.mtime, now)}
                </div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function AgentFileView({ path }: { path: string | null }) {
  const [saved, setSaved] = useState('')
  const [text, setText] = useState('')
  const [preview, setPreview] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    dirty = false
    setMsg('')
    if (!path) return setSaved(''), setText('')
    window.api
      .readAgentFile(path)
      .then((c) => (setSaved(c), setText(c)))
      .catch((e) => setMsg(e.message ?? String(e)))
  }, [path])

  const isDirty = text !== saved
  useEffect(() => {
    dirty = isDirty
    return () => {
      dirty = false
    }
  }, [isDirty])

  const save = async () => {
    if (!path || !isDirty) return
    try {
      await window.api.saveAgentFile(path, text)
      setSaved(text)
      setMsg('Enregistré')
    } catch (e: any) {
      setMsg(e.message ?? String(e))
    }
  }

  if (!path) return <div className="empty">Sélectionnez un fichier</div>
  return (
    <div className="agent-view">
      <div className="agent-bar">
        <span className="muted agent-path" title={path}>
          {path.replace(/^\/Users\/[^/]+/, '~')}
        </span>
        {msg && <span className="muted">{msg}</span>}
        <button className={preview ? 'primary' : ''} onClick={() => setPreview(!preview)}>
          Aperçu
        </button>
        <button className="primary" disabled={!isDirty} onClick={save}>
          {isDirty ? 'Enregistrer' : 'Enregistré'}
        </button>
      </div>
      {preview ? (
        <div className="markdown agent-preview" dangerouslySetInnerHTML={{ __html: mdToHtml(text) }} />
      ) : (
        <textarea
          className="agent-editor"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setMsg('')
          }}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
              e.preventDefault()
              save()
            }
          }}
        />
      )}
    </div>
  )
}
