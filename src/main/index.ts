import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, powerMonitor, shell } from 'electron'
import { join } from 'path'

import { loadStore, getStore, saveFromUi, saveStore } from './store'
import { openSession, writePty, resizePty, closePty, killAll, runningPtys } from './pty'
import { readLimits, sessionStatuses, setupStatusline, watchStatuses } from './limits'
import { forgetPrevious, freezeOpen, loadPrevious, previouslyOpen } from './reopen'
import { setupHooks, watchHooks } from './hooks'
import { activities, onClaudeEvent, reportScreen, setViewed, startActivity, viewedSessions } from './activity'
import { searchSessions } from './search'
import { importAll } from './import'
import { listPlans, readPlan } from './plans'
import { lastMessageTime } from './lastmessage'
import { sessionTranscript } from './usage'
import { createWorktree, listProjectWorktrees, projectRepos, removeWorktree, worktreeStatuses } from './worktrees'
import { changesMoved, fileDiff, listChanges, openInEditor, pushForPullRequest } from './changes'
import { listSubagents, readSubagent } from './subagents'
import { installedBrowsers, linkMenu, openLink, setBrowser } from './links'
import { setupMenu } from './menu'
import { listAgentFiles, readAgentFile, saveAgentFile } from './agentfiles'
import { autoTitles } from './titles'
import { cleanSchedules, runningSchedules, runSchedule, startScheduler, stopSchedules } from './scheduler'
import type { BrowserPref, Store } from '../shared/types'

const ARCHIVE_TTL_MS = 15 * 24 * 3600 * 1000
const APP_NAME = 'Jarvis'
const MAC = process.platform === 'darwin'
const ICON = join(__dirname, '../../build/icon.png')

// Garde le dossier de données historique (store.json) malgré le changement de nom.
app.setPath('userData', join(app.getPath('appData'), 'multitask'))
app.setName(APP_NAME)


let win: BrowserWindow | null = null
let quitting = false // fermeture réelle de l'app, et non de sa seule fenêtre
let resumeIds: string[] = [] // discussions à réafficher après un plantage de l'affichage
let crashes: number[] = []
const MAX_CRASHES = 3 // par minute ; au-delà, on demande avant de recharger encore

// L'affichage s'est arrêté : on le recharge. Claude tourne dans le processus principal et n'est pas interrompu.
async function onDisplayGone() {
  if (viewedSessions().length) resumeIds = viewedSessions()
  const now = Date.now()
  crashes = [...crashes.filter((t) => now - t < 60_000), now]
  if (crashes.length > MAX_CRASHES) {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      message: "L'affichage de Jarvis s'arrête sans cesse",
      detail: 'Vos discussions continuent en arrière-plan. Quitter Jarvis les arrête ; vous pourrez les reprendre ensuite.',
      buttons: ['Recharger', 'Quitter'],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 1) return app.quit()
    crashes = []
  }
  if (win && !win.isDestroyed()) win.webContents.reload()
}

// Supprime définitivement les discussions archivées depuis plus de 15 jours (l'entrée Jarvis seulement :
// le transcript Claude Code dans ~/.claude reste intact). Une archive sans date (import Switchboard) démarre son délai ici.
function purgeArchived() {
  const cur = getStore()
  const now = Date.now()
  let changed = false
  const sessions = cur.sessions.flatMap((s) => {
    if (!s.archived) return [s]
    if (!s.archivedAt) {
      changed = true
      return [{ ...s, archivedAt: now }]
    }
    if (now - s.archivedAt < ARCHIVE_TTL_MS) return [s]
    changed = true
    closePty(s.id)
    return []
  })
  if (!changed) return
  saveStore({ ...cur, sessions })
  if (win && !win.isDestroyed()) win.webContents.send('store:changed')
}

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: APP_NAME,
    // macOS prend l'icône de l'application ; Linux a besoin de celle de la fenêtre.
    icon: MAC && app.isPackaged ? undefined : ICON,
    minWidth: 900,
    minHeight: 560,
    ...(MAC
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 20, y: 22 },
          // Matériau système derrière la barre latérale ; macOS le rend opaque si « Réduire la transparence » est actif.
          vibrancy: 'sidebar' as const,
          backgroundColor: '#00000000'
        }
      : // Ailleurs, barre de titre du système et fond opaque (pas de matériau translucide).
        { backgroundColor: '#211c16' }),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), sandbox: false }
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url)
    return { action: 'deny' }
  })
  win.webContents.on('context-menu', (_e, { linkURL }) => win && linkURL && linkMenu(win, linkURL))
  // Lien cliqué dans un plan ou le rapport d'un agent : dans le navigateur, sans quitter l'interface.
  win.webContents.on('will-navigate', (e) => {
    if (e.url === win?.webContents.getURL()) return
    e.preventDefault()
    openLink(e.url)
  })
  win.webContents.on('render-process-gone', (_e, { reason }) => {
    if (!quitting && reason !== 'clean-exit') onDisplayGone()
  })
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  startScheduler(win)
  // Fermer la fenêtre la masque : les discussions et les tâches planifiées continuent (Cmd+Q pour tout arrêter).
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    // Ailleurs que sur macOS, fermer la fenêtre quitte Jarvis : même confirmation que pour Quitter.
    if (!MAC) return void app.quit()
    // Masquer une fenêtre en plein écran laisserait un écran noir.
    if (win?.isFullScreen()) {
      win.once('leave-full-screen', () => win?.hide())
      win.setFullScreen(false)
    } else win?.hide()
  })
  win.on('closed', () => {
    killAll()
    win = null
  })
}

app.whenReady().then(() => {
  // Packagée, l'icône vient du bundle (icon.icns) ; ce chemin ne sert qu'en développement.
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(ICON)
  const problem = loadStore()
  cleanSchedules()
  loadPrevious()
  setupHooks()
  setupStatusline()
  setupMenu(() => win)
  watchStatuses((s) => win && !win.isDestroyed() && win.webContents.send('status:changed', s))
  startActivity(() => win)
  watchHooks((id, e) => {
    onClaudeEvent(id, e)
    win?.webContents.send('claude:event', id, e)
  })

  ipcMain.handle('store:get', () => getStore())
  ipcMain.handle('store:save', (_e, s: Store) => saveFromUi(s))
  ipcMain.handle('dialog:folder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('pty:open', (_e, id: string, cols: number, rows: number) => openSession(win!, id, cols, rows))
  ipcMain.on('pty:write', (_e, id: string, d: string) => writePty(id, d))
  ipcMain.on('pty:resize', (_e, id: string, c: number, r: number) => resizePty(id, c, r))
  ipcMain.on('pty:close', (_e, id: string) => closePty(id))
  ipcMain.handle('pty:running', () => runningPtys())
  ipcMain.handle('app:resume', () => {
    const ids = resumeIds
    resumeIds = []
    return ids
  })
  ipcMain.handle('sessions:previous', () => previouslyOpen())
  ipcMain.on('sessions:forgetPrevious', () => forgetPrevious())
  ipcMain.handle('status:get', () => sessionStatuses())
  ipcMain.on('theme:set', (_e, pref: 'system' | 'dark' | 'light') => (nativeTheme.themeSource = pref))
  ipcMain.handle('activity:get', () => activities())
  ipcMain.on('activity:viewed', (_e, ids: string[]) => setViewed(ids))
  ipcMain.on('activity:screen', (_e, id: string, busy: boolean) => reportScreen(id, busy))
  ipcMain.handle('sessions:importAll', () => importAll())
  ipcMain.handle('sessions:search', (_e, q: string) => searchSessions(q))
  // Dernière activité de chaque discussion = horodatage de son dernier message.
  ipcMain.handle('sessions:mtimes', async () => {
    const { sessions, projects } = getStore()
    const out: Record<string, number> = {}
    await Promise.all(
      sessions.map(async (s) => {
        const p = projects.find((x) => x.id === s.projectId)
        if (!p) return
        try {
          const t = await lastMessageTime(sessionTranscript(s, p))
          if (t !== null) out[s.id] = t
        } catch {
          /* pas encore de transcript */
        }
      })
    )
    return out
  })
  ipcMain.handle('sessions:autoTitles', (_e, ids: string[]) => autoTitles(ids))
  ipcMain.handle('agents:list', () => listAgentFiles())
  ipcMain.handle('agents:read', (_e, path: string) => readAgentFile(path))
  ipcMain.handle('agents:save', (_e, path: string, content: string) => saveAgentFile(path, content))
  ipcMain.handle('plans:list', () => listPlans())
  ipcMain.handle('plans:read', (_e, file: string) => readPlan(file))
  ipcMain.handle('limits:get', () => readLimits())
  ipcMain.handle('git:repos', (_e, projectId: string) => projectRepos(projectId))
  ipcMain.handle('changes:list', (_e, id: string, bases: Record<string, string>, all: boolean, work: boolean) => listChanges(id, bases, all, work))
  ipcMain.handle('changes:moved', (_e, id: string) => changesMoved(id))
  ipcMain.handle('changes:diff', (_e, id: string, repo: string, base: string, file: string, work: boolean) => fileDiff(id, repo, base, file, work))
  ipcMain.handle('changes:push', (_e, id: string, repo: string, base: string, title: string, body: string) =>
    pushForPullRequest(id, repo, base, title, body)
  )
  ipcMain.handle('changes:edit', (_e, id: string, repo: string, base?: string, file?: string, work?: boolean) => openInEditor(id, repo, base, file, work))
  ipcMain.handle('clipboard:read', () => clipboard.readText())
  ipcMain.handle('links:browsers', () => installedBrowsers())
  ipcMain.on('links:browser', (_e, b: BrowserPref) => setBrowser(b))
  ipcMain.on('links:menu', (_e, url: string) => win && linkMenu(win, url))
  ipcMain.handle('subagents:list', (_e, id: string) => listSubagents(id))
  ipcMain.handle('subagents:read', (_e, id: string, agent: string, offset: number) => readSubagent(id, agent, offset))
  ipcMain.handle('worktree:create', (_e, projectId: string, sessionId: string, repo?: string) => createWorktree(projectId, sessionId, repo))
  ipcMain.handle('worktree:status', (_e, ids: string[]) => worktreeStatuses(ids))
  ipcMain.handle('worktree:remove', (_e, sessionId: string, force: boolean) => removeWorktree(sessionId, force))
  ipcMain.handle('worktree:list', (_e, projectId: string) => listProjectWorktrees(projectId))
  ipcMain.handle('shell:reveal', (_e, path: string) => shell.openPath(path))
  ipcMain.handle('schedule:run', (_e, id: string) => runSchedule(win, id))

  createWindow()
  if (problem) dialog.showMessageBox(win!, { type: 'warning', message: 'Données de Jarvis', detail: problem })
  purgeArchived()
  // L'app reste souvent ouverte plusieurs jours : on revérifie régulièrement.
  setInterval(purgeArchived, 3600 * 1000)
  app.on('activate', () => (win ? win.show() : createWindow()))
  // Extinction du Mac : ne pas la bloquer avec une question.
  powerMonitor.on('shutdown', () => {
    quitting = true
    freezeOpen(viewedSessions())
  })
})

app.on('before-quit', (e) => {
  const open = runningPtys().length
  const tasks = runningSchedules()
  if (!quitting && (open > 0 || tasks > 0)) {
    const busy = [
      open > 1 ? `${open} discussions sont ouvertes` : open ? 'Une discussion est ouverte' : '',
      tasks > 1 ? `${tasks} tâches planifiées sont en cours` : tasks ? 'Une tâche planifiée est en cours' : ''
    ].filter(Boolean)
    const choice = dialog.showMessageBoxSync({
      type: 'question',
      message: busy.join('\n'),
      detail:
        'Quitter Jarvis arrête Claude.' +
        (open ? ' Vous pourrez rouvrir vos discussions et les reprendre ensuite.' : '') +
        (tasks ? ' Une tâche interrompue ne reprend pas toute seule.' : ''),
      buttons: ['Quitter', 'Annuler'],
      defaultId: 0,
      cancelId: 1
    })
    if (choice === 1) return e.preventDefault()
  }
  quitting = true
  freezeOpen(viewedSessions())
  stopSchedules()
  killAll()
})
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())
