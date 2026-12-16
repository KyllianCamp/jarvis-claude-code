import { readdir, readFile, stat, writeFile } from 'fs/promises'
import { homedir } from 'os'
import { join } from 'path'
import { getStore } from './store'
import { projectDir } from './usage'
import type { AgentFile, AgentGroup } from '../shared/types'

// Seuls les fichiers listés peuvent être lus ou écrits : l'interface ne peut pas viser un chemin arbitraire.
let allowed = new Set<string>()

async function mdIn(dir: string, where: string): Promise<AgentFile[]> {
  let names: string[]
  try {
    names = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.md'))
  } catch {
    return []
  }
  const out = await Promise.all(
    names.map(async (name) => {
      const path = join(dir, name)
      try {
        const st = await stat(path)
        return st.isFile() ? { path, name, where, mtime: st.mtimeMs } : null
      } catch {
        return null
      }
    })
  )
  return out.filter((f): f is AgentFile => !!f)
}

const dedupe = (files: AgentFile[]) => {
  // Système de fichiers insensible à la casse (macOS) : AGENTS.md et agents.md désignent le même fichier.
  const seen = new Set<string>()
  return files.filter((f) => !seen.has(f.path.toLowerCase()) && !!seen.add(f.path.toLowerCase()))
}

const sortFiles = (files: AgentFile[]) => files.sort((a, b) => a.where.localeCompare(b.where) || a.name.localeCompare(b.name))

// Fichiers qui pilotent les agents : instructions (CLAUDE.md, AGENTS.md…), sous-agents, commandes, mémoire.
export async function listAgentFiles(): Promise<AgentGroup[]> {
  const claude = join(homedir(), '.claude')
  const groups: AgentGroup[] = []

  const global = dedupe([
    ...(await mdIn(claude, '~/.claude')),
    ...(await mdIn(join(claude, 'agents'), '~/.claude/agents')),
    ...(await mdIn(join(claude, 'commands'), '~/.claude/commands'))
  ])
  groups.push({ id: 'global', label: 'Global', files: sortFiles(global) })

  for (const p of getStore().projects) {
    const dot = join(p.path, '.claude')
    const rootNames = new Set(['claude.md', 'claude.local.md', 'agents.md', 'gemini.md'])
    const root = (await mdIn(p.path, './')).filter((f) => rootNames.has(f.name.toLowerCase()))
    const files = dedupe([
      ...root,
      ...(await mdIn(dot, '.claude')),
      ...(await mdIn(join(dot, 'agents'), '.claude/agents')),
      ...(await mdIn(join(dot, 'commands'), '.claude/commands')),
      ...(await mdIn(join(projectDir(p.path), 'memory'), 'mémoire'))
    ])
    if (files.length) groups.push({ id: p.id, label: p.name, files: sortFiles(files) })
  }

  allowed = new Set(groups.flatMap((g) => g.files.map((f) => f.path)))
  return groups
}

export async function readAgentFile(path: string): Promise<string> {
  if (!allowed.has(path)) throw new Error('Fichier non autorisé')
  return readFile(path, 'utf8')
}

export async function saveAgentFile(path: string, content: string): Promise<void> {
  if (!allowed.has(path)) throw new Error('Fichier non autorisé')
  await writeFile(path, content, 'utf8')
}
