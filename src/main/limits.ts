import { app } from 'electron'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, watch, writeFileSync } from 'fs'
import { join } from 'path'
import { execFile } from 'child_process'
import { homedir, userInfo } from 'os'
import type { Limits, LimitWindow, SessionStatus } from '../shared/types'
import { claudeHooks } from './hooks'
import { getStore } from './store'

const dir = () => join(app.getPath('userData'), 'statusline')
const statusFile = () => join(dir(), 'last-status.json')
// Dernier état contenant rate_limits : une session sans réponse encore n'envoie pas ce champ et ne doit pas l'effacer.
const limitsFile = () => join(dir(), 'last-limits.json')
const sessionsDir = () => join(dir(), 'discussions') // dernier état de chaque discussion
export const settingsFile = () => join(dir(), 'settings.json')

// Claude Code envoie son état (dont rate_limits) en JSON sur stdin du script statusLine.
// Le script le dépose tel quel dans un fichier que l'app relit.
export function setupStatusline(): void {
  mkdirSync(sessionsDir(), { recursive: true })
  const script = join(dir(), 'statusline.sh')
  writeFileSync(
    script,
    `#!/bin/sh
input=$(cat)
printf '%s' "$input" > "${statusFile()}"
case "$input" in
  *'"rate_limits"'*) printf '%s' "$input" > "${limitsFile()}.tmp" && mv "${limitsFile()}.tmp" "${limitsFile()}" ;;
esac
if [ -n "$JARVIS_SESSION" ]; then
  f="${sessionsDir()}/$JARVIS_SESSION"
  printf '%s' "$input" > "$f.tmp" && mv "$f.tmp" "$f.json"
fi
`
  )
  chmodSync(script, 0o755)
  writeFileSync(settingsFile(), JSON.stringify({ statusLine: { type: 'command', command: JSON.stringify(script) }, hooks: claudeHooks() }))
}

// Contexte utilisé, modèle et coût de chaque discussion.
export function sessionStatuses(): Record<string, SessionStatus> {
  const out: Record<string, SessionStatus> = {}
  for (const f of readdirSync(sessionsDir())) {
    if (!f.endsWith('.json')) continue
    try {
      const s = JSON.parse(readFileSync(join(sessionsDir(), f), 'utf8'))
      const c = s.context_window
      if (c?.used_percentage == null) continue // pas encore de réponse
      out[f.slice(0, -'.json'.length)] = {
        context: Number(c.used_percentage) || 0,
        size: Number(c.context_window_size) || 0,
        tokens: Math.round(((Number(c.used_percentage) || 0) / 100) * (Number(c.context_window_size) || 0)),
        model: String(s.model?.display_name ?? ''),
        cost: Number(s.cost?.total_cost_usd) || 0
      }
    } catch {
      /* fichier illisible : ignoré */
    }
  }
  return out
}

export function watchStatuses(onChange: (s: Record<string, SessionStatus>) => void): void {
  // Discussions supprimées depuis.
  const known = new Set(getStore().sessions.map((s) => s.id))
  for (const f of readdirSync(sessionsDir())) if (!known.has(f.split('.')[0])) rmSync(join(sessionsDir(), f), { force: true })
  let timer: NodeJS.Timeout | undefined
  let last = ''
  // Claude écrit plusieurs fois par seconde pendant qu'il travaille.
  watch(sessionsDir(), () => {
    timer ??= setTimeout(() => {
      timer = undefined
      const next = sessionStatuses()
      const text = JSON.stringify(next)
      if (text !== last) onChange(next)
      last = text
    }, 500)
  })
}

const readRateLimits = (file: string) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')).rate_limits ?? null
  } catch {
    return null
  }
}

// Limites calculées à partir des fichiers déposés par la statusline (à jour seulement après une réponse de Claude).
function readLocalLimits(): Limits | null {
  const rl = readRateLimits(limitsFile()) ?? readRateLimits(statusFile())
  if (!rl) return null
  const now = Date.now()
  // Une fenêtre dont l'heure de réinitialisation est passée est repartie à 0.
  const win = (w: any) => {
    if (!w) return null
    const resetsAt = Number(w.resets_at) || 0
    return resetsAt * 1000 <= now ? { pct: 0, resetsAt: 0 } : { pct: Number(w.used_percentage) || 0, resetsAt }
  }
  return { fiveHour: win(rl.five_hour), sevenDay: win(rl.seven_day) }
}

// Jeton OAuth de Claude Code : trousseau macOS, sinon ~/.claude/.credentials.json.
// Il n'est ni stocké ni journalisé, et n'est envoyé qu'à api.anthropic.com.
function readOAuthToken(): Promise<string | null> {
  const fromFile = () => {
    try {
      return JSON.parse(readFileSync(join(homedir(), '.claude', '.credentials.json'), 'utf8'))?.claudeAiOauth ?? null
    } catch {
      return null
    }
  }
  const pick = (c: any): string | null => {
    const o = c?.claudeAiOauth ?? c
    if (!o?.accessToken || (o.expiresAt && o.expiresAt <= Date.now())) return null
    return o.accessToken
  }
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') return resolve(pick(fromFile()))
    execFile('security', ['find-generic-password', '-a', userInfo().username, '-w', '-s', 'Claude Code-credentials'], (err, out) => {
      if (err) return resolve(pick(fromFile()))
      try {
        resolve(pick(JSON.parse(out.trim())))
      } catch {
        resolve(pick(fromFile()))
      }
    })
  })
}

const toWindow = (w: any): LimitWindow | null => {
  if (!w || w.utilization == null) return null
  const t = w.resets_at ? Date.parse(w.resets_at) : 0
  return { pct: Number(w.utilization) || 0, resetsAt: t ? Math.floor(t / 1000) : 0 }
}

let remote: { at: number; value: Limits | null } = { at: 0, value: null }
let inflight: Promise<Limits | null> | null = null
let backoffUntil = 0
const REFRESH_MS = 60_000

// Interroge l'API d'usage d'Anthropic (comme Switchboard) : disponible même sans réponse récente de Claude.
async function fetchRemoteLimits(): Promise<Limits | null> {
  const now = Date.now()
  if (now - remote.at < REFRESH_MS || now < backoffUntil) return remote.value
  if (inflight) return inflight
  inflight = (async () => {
    try {
      const token = await readOAuthToken()
      if (!token) return remote.value
      const res = await fetch('https://api.anthropic.com/api/oauth/usage', {
        headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'claude-code/2.1.74' },
        signal: AbortSignal.timeout(10_000)
      })
      if (res.status === 429) {
        backoffUntil = Date.now() + (parseInt(res.headers.get('retry-after') || '0', 10) || 120) * 1000
        return remote.value
      }
      if (!res.ok) return remote.value
      const j: any = await res.json()
      const value = { fiveHour: toWindow(j.five_hour), sevenDay: toWindow(j.seven_day) }
      if (value.fiveHour || value.sevenDay) remote = { at: Date.now(), value }
      return remote.value
    } catch {
      return remote.value
    } finally {
      // Même en cas d'échec, on attend avant de réessayer.
      remote.at = Math.max(remote.at, Date.now() - REFRESH_MS + 15_000)
      inflight = null
    }
  })()
  return inflight
}

export async function readLimits(): Promise<Limits | null> {
  return (await fetchRemoteLimits()) ?? readLocalLimits()
}
