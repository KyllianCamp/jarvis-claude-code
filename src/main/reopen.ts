import { app } from 'electron'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getStore } from './store'

// Discussions ouvertes, notées au fil de l'eau : au lancement suivant, Jarvis propose de les rouvrir,
// même après un arrêt brutal.
const file = () => join(app.getPath('userData'), 'ouvertes.json')

let previous: string[] = [] // ouvertes la dernière fois, et pas encore rouvertes ni écartées
let current: string[] = []
let frozen = false // Jarvis se ferme : ses discussions s'arrêtent, mais la liste doit rester

const known = (ids: unknown): string[] => {
  const live = new Set(getStore().sessions.filter((s) => !s.archived).map((s) => s.id))
  return Array.isArray(ids) ? ids.filter((id) => live.has(id)) : []
}

function write(first: string[] = []) {
  try {
    writeFileSync(file(), JSON.stringify([...new Set([...first.filter((id) => current.includes(id)), ...current, ...previous])]))
  } catch {
    /* sans gravité : rien ne sera proposé */
  }
}

export function loadPrevious(): void {
  try {
    previous = known(JSON.parse(readFileSync(file(), 'utf8')))
  } catch {
    previous = []
  }
}

export function noteOpen(ids: string[]): void {
  if (frozen) return
  current = ids
  previous = previous.filter((id) => !ids.includes(id))
  write()
}

// `viewed` : discussions à l'écran, à réafficher en premier.
export function freezeOpen(viewed: string[]): void {
  if (frozen) return
  write(viewed)
  frozen = true
}

export const previouslyOpen = () => (previous = known(previous))
export function forgetPrevious(): void {
  previous = []
  if (!frozen) write()
}
