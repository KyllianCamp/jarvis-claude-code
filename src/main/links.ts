import { execFile } from 'child_process'
import { clipboard, Menu, shell, type BrowserWindow } from 'electron'
import { existsSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Browser, BrowserPref } from '../shared/types'

// Ouverture des liens internet : navigateur choisi dans les paramètres, ou au clic droit sur le lien.

const APPS: Record<Browser, string> = { chrome: 'Google Chrome', safari: 'Safari' }
const appPath = (b: Browser) => ['/Applications', join(homedir(), 'Applications')].map((dir) => join(dir, `${APPS[b]}.app`)).find((p) => existsSync(p))

let preferred: BrowserPref = 'system'
export const setBrowser = (b: BrowserPref) => void (preferred = b)
export const installedBrowsers = () => (Object.keys(APPS) as Browser[]).filter(appPath)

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
  execFile('/usr/bin/open', ['-a', path, address], (e) => e && shell.openExternal(address))
}

export function linkMenu(win: BrowserWindow, url: string) {
  const address = webAddress(url)
  if (!address) return
  const mail = address.startsWith('mailto:')
  Menu.buildFromTemplate([
    ...(mail
      ? [{ label: 'Écrire un message', click: () => openLink(address) }]
      : installedBrowsers().map((b) => ({ label: `Ouvrir dans ${APPS[b].replace('Google ', '')}`, click: () => openLink(address, b) }))),
    { type: 'separator' as const },
    { label: 'Copier le lien', click: () => clipboard.writeText(mail ? address.slice('mailto:'.length) : address) }
  ]).popup({ window: win })
}
