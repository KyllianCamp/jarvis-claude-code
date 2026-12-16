import { readdir, readFile, stat } from 'fs/promises'
import { homedir } from 'os'
import { basename, join } from 'path'
import type { PlanInfo } from '../shared/types'

// Plans générés par le mode plan de Claude Code.
const dir = () => join(homedir(), '.claude', 'plans')

export async function listPlans(): Promise<PlanInfo[]> {
  let files: string[]
  try {
    files = (await readdir(dir())).filter((f) => f.endsWith('.md'))
  } catch {
    return []
  }
  const plans = await Promise.all(
    files.map(async (file) => {
      const path = join(dir(), file)
      const [raw, st] = await Promise.all([readFile(path, 'utf8'), stat(path)])
      const title = /^#\s+(.+)$/m.exec(raw)?.[1].trim() || file.replace(/\.md$/, '')
      return { file, title, mtime: st.mtimeMs }
    })
  )
  return plans.sort((a, b) => b.mtime - a.mtime)
}

export async function readPlan(file: string): Promise<string> {
  // basename : empêche de sortir du dossier des plans.
  return readFile(join(dir(), basename(file)), 'utf8')
}
