import * as pty from 'node-pty'
import type { BrowserWindow } from 'electron'
import { getStore, saveStore } from './store'
import { existsSync } from 'fs'
import { cleanEnv } from './env'
import { settingsFile } from './limits'
import { sessionCwd, sessionTranscript } from './usage'
import { ensureWorktree } from './worktrees'
import { sessionEnded, sessionStarted } from './activity'
import { noteOpen } from './reopen'

const ptys = new Map<string, pty.IPty>()
const starts = new Map<string, number>() // heure de lancement de Claude
// Fin de ce que chaque terminal a reçu, pour le redessiner si l'affichage est rechargé.
const outputs = new Map<string, { chunks: string[]; size: number }>()
const MAX_OUTPUT = 1_000_000
const starting = new Set<string>() // ouverture en cours (recréation d'un worktree)

// Shell de login pour récupérer le PATH de l'utilisateur (l'app lancée depuis le Finder ne l'a pas).
const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')

export async function openSession(win: BrowserWindow, sessionId: string, cols: number, rows: number): Promise<void> {
  if (starting.has(sessionId)) return
  // Claude tourne déjà : l'affichage a été rechargé, on lui rend l'écran.
  if (ptys.has(sessionId)) {
    win.webContents.send('pty:replay', sessionId, outputs.get(sessionId)?.chunks.join('') ?? '')
    resizePty(sessionId, cols, rows)
    return
  }
  let store = getStore()
  let session = store.sessions.find((s) => s.id === sessionId)
  let project = session && store.projects.find((p) => p.id === session!.projectId)
  if (!session || !project) return
  if (session.worktree) {
    starting.add(sessionId)
    try {
      await ensureWorktree(project.path, session.worktree)
    } catch (e: any) {
      if (!win.isDestroyed()) win.webContents.send('pty:data', sessionId, `\r\n[worktree indisponible] ${e.message ?? e}\r\n`)
      return
    } finally {
      starting.delete(sessionId)
    }
    if (ptys.has(sessionId)) return
    store = getStore()
    session = store.sessions.find((s) => s.id === sessionId)
    project = session && store.projects.find((p) => p.id === session!.projectId)
    if (!session || !project) return
  }

  // Le transcript n'existe qu'après le premier message : sans lui, --resume échouerait.
  const flag = existsSync(sessionTranscript(session, project)) ? `--resume ${session.id}` : `--session-id ${session.id}`
  const p = pty.spawn(shell, ['-l', '-c', `claude --settings '${settingsFile()}' ${flag}`], {
    name: 'xterm-256color',
    cols,
    rows,
    cwd: sessionCwd(session, project),
    env: cleanEnv({ JARVIS_SESSION: sessionId }) // identifie la discussion dans les hooks
  })
  ptys.set(sessionId, p)
  starts.set(sessionId, Date.now())
  noteOpen(runningPtys())

  if (!session.started) {
    saveStore({
      ...store,
      sessions: store.sessions.map((s) => (s.id === sessionId ? { ...s, started: true } : s))
    })
  }

  const send = (channel: string, ...args: unknown[]) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args)
  }
  send('pty:started', sessionId)
  sessionStarted(sessionId)
  const output = { chunks: [] as string[], size: 0 }
  outputs.set(sessionId, output)
  p.onData((d) => {
    output.chunks.push(d)
    output.size += d.length
    while (output.size > MAX_OUTPUT && output.chunks.length > 1) output.size -= output.chunks.shift()!.length
    send('pty:data', sessionId, d)
  })
  p.onExit(() => {
    // Fermée puis rouverte aussitôt : un nouveau processus a déjà pris la place, ne pas l'effacer.
    if (ptys.has(sessionId) && ptys.get(sessionId) !== p) return
    ptys.delete(sessionId)
    outputs.delete(sessionId)
    noteOpen(runningPtys())
    sessionEnded(sessionId)
    send('pty:exit', sessionId)
  })
}

export const runningPtys = () => [...ptys.keys()]
export const startedAt = (id: string) => (ptys.has(id) ? starts.get(id) : undefined)
export const writePty = (id: string, d: string) => ptys.get(id)?.write(d)
export const resizePty = (id: string, c: number, r: number) => ptys.get(id)?.resize(c, r)
export const closePty = (id: string) => {
  ptys.get(id)?.kill()
  ptys.delete(id)
  outputs.delete(id)
  noteOpen(runningPtys())
}
export const killAll = () => {
  ptys.forEach((p) => {
    try {
      p.kill()
    } catch {
      /* déjà terminé */
    }
  })
  ptys.clear()
  outputs.clear()
}
