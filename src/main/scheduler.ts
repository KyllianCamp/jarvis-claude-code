import { spawn } from 'child_process'
import type { BrowserWindow } from 'electron'
import { notify } from './activity'
import { cleanEnv } from './env'
import { getStore, saveStore } from './store'
import type { Schedule } from '../shared/types'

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

export function runSchedule(win: BrowserWindow | null, id: string): void {
  const store = getStore()
  const sch = store.schedules.find((s) => s.id === id)
  const project = sch && store.projects.find((p) => p.id === sch.projectId)
  if (!sch || !project) return

  // Marque immédiatement le lancement pour éviter les doubles exécutions.
  const patch = (p: Partial<Schedule>) => {
    const cur = getStore()
    saveStore({ ...cur, schedules: cur.schedules.map((s) => (s.id === id ? { ...s, ...p } : s)) })
    if (win && !win.isDestroyed()) win.webContents.send('store:changed')
  }
  patch({ lastRun: Date.now(), lastOutput: 'En cours…' })

  const child = spawn(shell, ['-l', '-c', 'claude -p "$PROMPT"'], {
    cwd: project.path,
    env: cleanEnv({ PROMPT: sch.prompt })
  })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (out += d))
  child.on('close', (code) => {
    patch({ lastOutput: `[exit ${code}]\n${out}`.slice(-20_000) })
    notify(sch.name, code === 0 ? 'Tâche planifiée terminée' : `La tâche planifiée a échoué (code ${code})`)
  })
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
