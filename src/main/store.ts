import { app } from 'electron'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import type { Store } from '../shared/types'

const file = () => join(app.getPath('userData'), 'store.json')

let data: Store = { projects: [], sessions: [], schedules: [] }

export function loadStore(): Store {
  try {
    // tickets et jiraColumns : restes de l'ancienne synchronisation Jira, qu'on ne conserve plus.
    const { tickets, jiraColumns, ...saved } = JSON.parse(readFileSync(file(), 'utf8'))
    data = { ...data, ...saved }
  } catch {
    /* premier lancement */
  }
  return data
}

export function getStore(): Store {
  return data
}

export function saveStore(next: Store): void {
  data = next
  mkdirSync(dirname(file()), { recursive: true })
  writeFileSync(file(), JSON.stringify(data, null, 2))
}
