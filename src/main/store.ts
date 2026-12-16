import { app } from 'electron'
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'fs'
import { join } from 'path'
import type { Store } from '../shared/types'

const dir = () => app.getPath('userData')
const file = () => join(dir(), 'store.json')
const backupDir = () => join(dir(), 'sauvegardes')
const KEEP_DAYS = 10

let data: Store = { projects: [], sessions: [], schedules: [] }

function read(path: string): Store {
  // tickets et jiraColumns : restes de l'ancienne synchronisation Jira, qu'on ne conserve plus.
  const { tickets, jiraColumns, ...saved } = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(saved.projects) || !Array.isArray(saved.sessions)) throw new Error('Fichier incomplet')
  return { schedules: [], ...saved }
}

const backups = () => {
  try {
    return readdirSync(backupDir()).filter((f) => /^store-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().reverse()
  } catch {
    return []
  }
}

// Une copie par jour, prise au démarrage d'un fichier valide ; les plus anciennes sont supprimées.
function backup() {
  mkdirSync(backupDir(), { recursive: true })
  const today = join(backupDir(), `store-${new Date().toLocaleDateString('sv')}.json`)
  if (!existsSync(today)) copyFileSync(file(), today)
  for (const f of backups().slice(KEEP_DAYS)) rmSync(join(backupDir(), f))
}

// Charge les données. Si le fichier est illisible, reprend la dernière sauvegarde valide et met l'original de côté.
// Renvoie un message à montrer à l'utilisateur dans ce cas.
export function loadStore(): string | null {
  if (!existsSync(file())) return null // premier lancement
  try {
    data = read(file())
    backup()
    return null
  } catch {
    const aside = join(dir(), `store-illisible-${Date.now()}.json`)
    copyFileSync(file(), aside)
    for (const f of backups()) {
      try {
        data = read(join(backupDir(), f))
        return `Le fichier de données était illisible. La sauvegarde du ${f.slice(6, 16)} a été reprise.\n\nFichier d'origine conservé : ${aside}`
      } catch {
        /* sauvegarde précédente */
      }
    }
    return `Le fichier de données est illisible et aucune sauvegarde n'est disponible.\n\nFichier d'origine conservé : ${aside}`
  }
}

export function getStore(): Store {
  return data
}

// Écrit à côté puis remplace : un arrêt brutal laisse toujours un fichier complet, l'ancien ou le nouveau.
export function saveStore(next: Store): void {
  data = next
  mkdirSync(dir(), { recursive: true })
  const tmp = file() + '.tmp'
  const fd = openSync(tmp, 'w')
  try {
    writeSync(fd, JSON.stringify(data, null, 2))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, file())
}

// L'interface envoie tout le store, parfois établi juste avant une écriture du processus principal :
// les champs que seul ce dernier renseigne sont donc repris de la version courante.
export function saveFromUi(next: Store): void {
  const sessions = new Map(data.sessions.map((s) => [s.id, s]))
  const schedules = new Map(data.schedules.map((s) => [s.id, s]))
  saveStore({
    ...next,
    sessions: next.sessions.map((s) => (sessions.get(s.id)?.started ? { ...s, started: true } : s)),
    schedules: next.schedules.map((s) => {
      const cur = schedules.get(s.id)
      return cur ? { ...s, lastRun: cur.lastRun, lastOutput: cur.lastOutput } : s
    })
  })
}
