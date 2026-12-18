import { useEffect, useLayoutEffect, useState } from 'react'
import type { Browser, BrowserPref } from '../../shared/types'
import { CloseIcon } from './icons'
import { Segmented } from './motion'
import { MAC } from './platform'

export type ThemePref = 'system' | 'dark' | 'light'

const THEME_OPTIONS: [ThemePref, string][] = [
  ['system', 'Système'],
  ['dark', 'Sombre'],
  ['light', 'Clair']
]

export const PALETTES = [
  ['miel', 'Miel'],
  ['ocean', 'Océan'],
  ['menthe', 'Menthe'],
  ['lavande', 'Lavande'],
  ['rose', 'Rose'],
  ['graphite', 'Graphite']
] as const
export type Palette = (typeof PALETTES)[number][0]

const readPalette = (): Palette => {
  try {
    return PALETTES.find(([id]) => id === localStorage.getItem('palette'))?.[0] ?? 'miel'
  } catch {
    return 'miel'
  }
}

// Couleurs de l'interface (mémorisées), appliquées sur <html data-palette>.
export function usePalette(): [Palette, (p: Palette) => void] {
  const [palette, setPalette] = useState<Palette>(readPalette)
  // Avant l'affichage : le terminal lit ses couleurs dans la feuille de style.
  useLayoutEffect(() => {
    document.documentElement.dataset.palette = palette
  }, [palette])
  const update = (p: Palette) => {
    setPalette(p)
    try {
      localStorage.setItem('palette', p)
    } catch {
      /* stockage indisponible */
    }
  }
  return [palette, update]
}

const BROWSER_LABELS: Record<BrowserPref, string> = { system: 'Par défaut', chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox' }

const readBrowser = (): BrowserPref => {
  try {
    const v = localStorage.getItem('browser')
    return v === 'chrome' || v === 'safari' || v === 'firefox' ? v : 'system'
  } catch {
    return 'system'
  }
}

// Navigateur où s'ouvrent les liens (mémorisé).
export function useBrowser(): [BrowserPref, (b: BrowserPref) => void] {
  const [browser, setBrowser] = useState<BrowserPref>(readBrowser)
  useEffect(() => window.api.setBrowser(browser), [browser])
  const update = (b: BrowserPref) => {
    setBrowser(b)
    try {
      localStorage.setItem('browser', b)
    } catch {
      /* stockage indisponible */
    }
  }
  return [browser, update]
}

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
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  // Le matériau système de la fenêtre et les menus suivent le thème choisi.
  useEffect(() => window.api.setTheme(pref), [pref])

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
  palette,
  onPalette,
  browser,
  onBrowser,
  notifications,
  onNotifications,
  onImportAll,
  onClose
}: {
  theme: ThemePref
  onTheme: (t: ThemePref) => void
  palette: Palette
  onPalette: (p: Palette) => void
  browser: BrowserPref
  onBrowser: (b: BrowserPref) => void
  notifications: boolean
  onNotifications: (on: boolean) => void
  onImportAll: () => Promise<void>
  onClose: () => void
}) {
  const [importing, setImporting] = useState(false)
  const [browsers, setBrowsers] = useState<Browser[] | null>(null)
  useEffect(() => void window.api.getBrowsers().then(setBrowsers), [])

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
          <button className="icon modal-close" title="Fermer" onClick={onClose}><CloseIcon /></button>
        </div>

        <div className="setting">
          <div>
            <div className="setting-label">Apparence</div>
            <div className="muted">« Système » suit le réglage {MAC ? 'de macOS' : 'du système'}.</div>
          </div>
          <Segmented className="segmented" options={THEME_OPTIONS} value={theme} onChange={onTheme} />
        </div>

        <div className="setting colors">
          <div className="setting-label">Couleurs</div>
          <div className="swatches" role="radiogroup" aria-label="Couleurs">
            {PALETTES.map(([id, label]) => (
              <button key={id} role="radio" aria-checked={palette === id} className={'swatch' + (palette === id ? ' on' : '')} onClick={() => onPalette(id)}>
                <span className="swatch-chip" data-palette={id} />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="setting">
          <div>
            <div className="setting-label">Ouvrir les liens avec</div>
            <div className="muted">Un clic droit sur un lien permet de choisir au cas par cas.</div>
          </div>
          {browsers && (
            <Segmented
              className="segmented"
              options={(['system', ...browsers] as BrowserPref[]).map((b) => [b, BROWSER_LABELS[b]] as const)}
              value={browser}
              onChange={onBrowser}
            />
          )}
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
