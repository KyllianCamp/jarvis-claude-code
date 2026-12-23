import { app, Notification, type BrowserWindow } from 'electron'
import type { Activities, ActivityState, ClaudeEvent } from '../shared/types'
import { getStore } from './store'

// Ce que fait Claude dans chaque discussion ouverte, et ce que l'utilisateur n'a pas encore vu.
const states = new Map<string, ActivityState>()
const unread = new Set<string>()
let viewed: string[] = [] // discussions affichées dans Jarvis, celle qui a le clavier en premier
let getWin: () => BrowserWindow | null = () => null

const isLooking = (id: string) => viewed.includes(id) && !!getWin()?.isVisible() && !!getWin()?.isFocused()

export const activities = (): Activities => Object.fromEntries([...states].map(([id, state]) => [id, { state, unread: unread.has(id) }]))

function publish() {
  const win = getWin()
  if (win && !win.isDestroyed()) win.webContents.send('activity:changed', activities())
  app.dock?.setBadge(unread.size ? String(unread.size) : '')
}

function set(id: string, state: ActivityState) {
  states.set(id, state)
  if (state === 'working' || state === 'idle' || isLooking(id)) unread.delete(id)
  else unread.add(id)
  publish()
}

export function startActivity(win: () => BrowserWindow | null) {
  getWin = win
  app.on('browser-window-focus', () => setViewed(viewed))
}

export const viewedSessions = () => viewed

export function setViewed(ids: string[]) {
  viewed = ids
  const seen = ids.filter((id) => isLooking(id) && unread.delete(id))
  if (seen.length) publish()
}

// Claude vient d'être lancé, ou s'est arrêté.
export const sessionStarted = (id: string) => set(id, 'idle')
export function sessionEnded(id: string) {
  states.delete(id)
  unread.delete(id)
  publish()
}

// Aucun hook ne signale une interruption (Échap) ni la réponse à une autorisation : l'interface le lit à l'écran.
export function reportScreen(id: string, busy: boolean) {
  const cur = states.get(id)
  if (cur === 'working' || cur === 'approval') set(id, busy ? 'working' : 'idle')
}

const live = new Set<Notification>() // une notification libérée par le ramasse-miettes perdrait son clic

export function notify(title: string, body: string, onClick?: () => void) {
  if (getStore().settings?.notifications === false || !Notification.isSupported()) return
  const n = new Notification({ title, body })
  live.add(n)
  n.on('click', () => {
    const win = getWin()
    win?.show()
    win?.focus()
    onClick?.()
    live.delete(n)
  })
  n.on('close', () => live.delete(n))
  n.on('failed', (_e, error) => {
    console.error('Notification refusée :', error)
    live.delete(n)
  })
  n.show()
}

const plain = (md: string) => md.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim()

export function onClaudeEvent(id: string, e: ClaudeEvent) {
  if (!states.has(id)) return // discussion fermée entre-temps
  const alert = (body: string) => {
    if (isLooking(id)) return
    const title = getStore().sessions.find((s) => s.id === id)?.title ?? 'Jarvis'
    notify(title, body, () => getWin()?.webContents.send('session:open', id))
  }
  if (e.kind === 'prompt') set(id, 'working')
  else if (e.kind === 'reply') {
    set(id, 'done')
    alert(plain(e.text ?? '').slice(0, 180) || 'Claude a terminé')
  } else if (e.kind === 'error') {
    set(id, 'error')
    alert(`Erreur : ${plain(e.text ?? '').slice(0, 160)}`)
  } else {
    set(id, 'approval')
    // Une demande réglée aussitôt (règle, réponse immédiate) ne mérite pas de notification.
    setTimeout(() => states.get(id) === 'approval' && alert(e.text || 'Claude attend votre accord'), 2000)
  }
}
