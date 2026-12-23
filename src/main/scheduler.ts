import { spawn, type ChildProcess } from 'child_process'
import type { BrowserWindow } from 'electron'
import { notify } from './activity'
import { cleanEnv } from './env'
import { getStore, saveStore } from './store'
import { RUNNING, type Schedule } from '../shared/types'

const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')

function isDue(s: Schedule, now: Date): boolean {
  if (!s.enabled) return false
  const last = s.lastRun ?? 0
  if (s.kind === 'interval') return now.getTime() - last >= s.everyMinutes * 60_000
  const [h, m] = s.dailyAt.split(':').map(Number)
  const target = new Date(now)
  target.setHours(h, m, 0, 0)
  return now >= target && last < target.getTime()
}

const MAX_OUTPUT = 20_000
const INTERRUPTED = 'Interrompue : Jarvis a été fermé pendant la tâche'
const running = new Map<string, ChildProcess>() // tâches en cours

const patch = (id: string, p: Partial<Schedule>) => {
  const cur = getStore()
  saveStore({ ...cur, schedules: cur.schedules.map((s) => (s.id === id ? { ...s, ...p } : s)) })
}

export function runSchedule(win: BrowserWindow | null, id: string): void {
  // Une tâche plus longue que son intervalle ne doit pas tourner en double.
  if (running.has(id)) return
  const store = getStore()
  const sch = store.schedules.find((s) => s.id === id)
  const project = sch && store.projects.find((p) => p.id === sch.projectId)
  if (!sch || !project) return

  const update = (p: Partial<Schedule>) => {
    patch(id, p)
    if (win && !win.isDestroyed()) win.webContents.send('store:changed')
  }
  update({ lastRun: Date.now(), lastOutput: RUNNING })

  // Groupe de processus à part : l'arrêter arrête aussi ce que Claude a lancé.
  const child = spawn(shell, ['-l', '-c', 'claude -p "$PROMPT"'], {
    cwd: project.path,
    env: cleanEnv({ PROMPT: sch.prompt }),
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true
  })
  running.set(id, child)
  let out = ''
  const add = (d: Buffer) => void (out = (out + d).slice(-MAX_OUTPUT))
  child.stdout.on('data', add)
  child.stderr.on('data', add)
  const finish = (result: string, message: string) => {
    if (running.get(id) !== child) return // arrêtée avec Jarvis, ou déjà terminée
    running.delete(id)
    update({ lastOutput: result })
    notify(sch.name, message)
  }
  // Dossier du projet disparu, par exemple : la tâche n'a pas pu démarrer.
  child.on('error', (e) => finish(`Impossible de lancer la tâche : ${e.message}`, "La tâche planifiée n'a pas pu démarrer"))
  child.on('close', (code) =>
    finish(`[exit ${code}]\n${out}`, code === 0 ? 'Tâche planifiée terminée' : `La tâche planifiée a échoué (code ${code})`)
  )
}

export const runningSchedules = () => running.size

// Jarvis se ferme : les tâches en cours s'arrêtent avec lui, et leur résultat le dit.
export function stopSchedules(): void {
  for (const [id, child] of running) {
    running.delete(id)
    patch(id, { lastOutput: INTERRUPTED })
    try {
      if (child.pid) process.kill(-child.pid)
    } catch {
      /* déjà terminée */
    }
  }
}

// Au démarrage : une tâche restée « En cours… » a été coupée par un arrêt brutal.
export function cleanSchedules(): void {
  for (const s of getStore().schedules) if (s.lastOutput === RUNNING) patch(s.id, { lastOutput: INTERRUPTED })
}

export function startScheduler(win: BrowserWindow): NodeJS.Timeout {
  const timer = setInterval(() => {
    if (win.isDestroyed()) return clearInterval(timer)
    const now = new Date()
    for (const s of getStore().schedules) if (isDue(s, now)) runSchedule(win, s.id)
  }, 30_000)
  win.on('closed', () => clearInterval(timer))
  return timer
}
