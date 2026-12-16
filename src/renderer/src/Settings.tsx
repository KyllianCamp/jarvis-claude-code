import { useEffect, useState } from 'react'
import { readVoicePrefs, saveVoicePrefs, type VoicePrefs } from './voice/prefs'

export type ThemePref = 'system' | 'dark' | 'light'

const THEME_OPTIONS: [ThemePref, string][] = [
  ['system', 'Système'],
  ['dark', 'Sombre'],
  ['light', 'Clair']
]

const readPref = (): ThemePref => {
  try {
    const v = localStorage.getItem('theme')
    return v === 'dark' || v === 'light' || v === 'system' ? v : 'dark'
  } catch {
    return 'dark'
  }
}

// Préférence de thème (mémorisée) et thème effectif, appliqué sur <html data-theme>.
export function useTheme(): [ThemePref, (t: ThemePref) => void, 'dark' | 'light'] {
  const [pref, setPref] = useState<ThemePref>(readPref)
  const media = window.matchMedia('(prefers-color-scheme: light)')
  const [systemLight, setSystemLight] = useState(media.matches)

  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setSystemLight(e.matches)
    media.addEventListener('change', on)
    return () => media.removeEventListener('change', on)
  }, [])

  const theme = pref === 'system' ? (systemLight ? 'light' : 'dark') : pref
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  const update = (t: ThemePref) => {
    setPref(t)
    try {
      localStorage.setItem('theme', t)
    } catch {
      /* stockage indisponible */
    }
  }
  return [pref, update, theme]
}

export function Settings({
  theme,
  onTheme,
  notifications,
  onNotifications,
  onImportAll,
  onClose
}: {
  theme: ThemePref
  onTheme: (t: ThemePref) => void
  notifications: boolean
  onNotifications: (on: boolean) => void
  onImportAll: () => Promise<void>
  onClose: () => void
}) {
  const [importing, setImporting] = useState(false)
  const [voices, setVoices] = useState<string[]>([])
  const [voice, setVoice] = useState<VoicePrefs>(readVoicePrefs)
  const changeVoice = (patch: Partial<VoicePrefs>) => {
    const next = { ...voice, ...patch }
    setVoice(next)
    saveVoicePrefs(next)
  }

  useEffect(() => {
    window.api.listVoices().then(setVoices)
  }, [])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal settings" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Paramètres</h3>
          <button className="icon modal-close" title="Fermer" onClick={onClose}>×</button>
        </div>

        <div className="setting">
          <div>
            <div className="setting-label">Apparence</div>
            <div className="muted">« Système » suit le réglage de macOS.</div>
          </div>
          <div className="segmented">
            {THEME_OPTIONS.map(([id, label]) => (
              <button key={id} className={theme === id ? 'on' : ''} onClick={() => onTheme(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="setting">
          <div>
            <div className="setting-label">Notifications</div>
            <div className="muted">Quand Claude a répondu ou attend votre accord dans une discussion que vous ne regardez pas.</div>
          </div>
          <input type="checkbox" checked={notifications} onChange={(e) => onNotifications(e.target.checked)} />
        </label>

        <div className="setting">
          <div>
            <div className="setting-label">Voix de Claude</div>
            <div className="muted">
              Lit les réponses pendant une conversation vocale. D'autres voix, plus naturelles, se téléchargent dans Réglages Système › Accessibilité.
            </div>
          </div>
          <div className="voice-setting">
            <select value={voice.voice} onChange={(e) => changeVoice({ voice: e.target.value })}>
              <option value="">Voix du système</option>
              {voices.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <div className="voice-rate">
              <input
                type="range"
                min={140}
                max={280}
                step={10}
                title="Vitesse de lecture"
                value={voice.rate}
                onChange={(e) => changeVoice({ rate: Number(e.target.value) })}
              />
              <button onClick={() => window.api.speak('Bonjour, voici la voix qui lira mes réponses.', voice.voice, voice.rate)}>Écouter</button>
            </div>
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="setting-label">Importer depuis Claude Code</div>
            <div className="muted">Crée tous les projets et importe toutes les conversations Claude Code existantes.</div>
          </div>
          <button
            disabled={importing}
            onClick={async () => {
              setImporting(true)
              try {
                await onImportAll()
              } finally {
                setImporting(false)
              }
            }}
          >
            {importing ? 'Import…' : 'Tout importer'}
          </button>
        </div>
      </div>
    </div>
  )
}
