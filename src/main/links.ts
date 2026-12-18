import { execFile, spawn } from 'child_process'
import { clipboard, Menu, shell, type BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Browser, BrowserPref } from '../shared/types'

// Ouverture des liens internet : navigateur choisi dans les paramètres, ou au clic droit sur le lien.

const MAC = process.platform === 'darwin'
const NAMES: Record<Browser, string> = { chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox' }
// macOS : l'application ; Linux : la commande.
const MAC_APPS: Partial<Record<Browser, string>> = { chrome: 'Google Chrome', safari: 'Safari', firefox: 'Firefox' }
const COMMANDS: Partial<Record<Browser, string[]>> = { chrome: ['google-chrome', 'google-chrome-stable'], firefox: ['firefox'] }

const inPath = (names: string[]) =>
  names.flatMap((n) => (process.env.PATH ?? '').split(':').filter(Boolean).map((dir) => join(dir, n))).find((p) => existsSync(p))

function appPath(b: Browser): string | undefined {
  if (MAC) {
    const app = MAC_APPS[b]
    return app && ['/Applications', join(homedir(), 'Applications')].map((dir) => join(dir, `${app}.app`)).find((p) => existsSync(p))
  }
  return inPath(COMMANDS[b] ?? [])
}

let preferred: BrowserPref = 'system'
export const setBrowser = (b: BrowserPref) => void (preferred = b)
// Sur macOS, Chrome et Safari, comme avant ; ailleurs, Chrome et Firefox.
export const installedBrowsers = () => ((MAC ? ['chrome', 'safari'] : ['chrome', 'firefox']) as Browser[]).filter((b) => appPath(b))

// Seules les adresses internet : un lien affiché par Claude ne doit rien pouvoir lancer d'autre.
function webAddress(url: string): string | null {
  try {
    const u = new URL(url)
    return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null
  } catch {
    return null
  }
}

export function openLink(url: string, browser: BrowserPref = preferred) {
  const address = webAddress(url)
  if (!address) return
  const path = browser !== 'system' && !address.startsWith('mailto:') && appPath(browser)
  if (!path) return void shell.openExternal(address)
  if (MAC) return void execFile('/usr/bin/open', ['-a', path, address], (e) => e && shell.openExternal(address))
  const child = spawn(path, [address], { detached: true, stdio: 'ignore' })
  child.on('error', () => shell.openExternal(address))
  child.unref()
}

export function linkMenu(win: BrowserWindow, url: string) {
  const address = webAddress(url)
  if (!address) return
  const mail = address.startsWith('mailto:')
  Menu.buildFromTemplate([
    ...(mail
      ? [{ label: 'Écrire un message', click: () => openLink(address) }]
      : installedBrowsers().map((b) => ({ label: `Ouvrir dans ${NAMES[b]}`, click: () => openLink(address, b) }))),
    { type: 'separator' as const },
    { label: 'Copier le lien', click: () => clipboard.writeText(mail ? address.slice('mailto:'.length) : address) }
  ]).popup({ window: win })
}
