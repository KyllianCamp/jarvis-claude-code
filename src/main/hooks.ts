import { app } from 'electron'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, watch, writeFileSync } from 'fs'
import { join } from 'path'
import type { ClaudeEvent } from '../shared/types'

// Les hooks de Claude Code préviennent Jarvis quand un message part, quand une réponse est prête ou quand une
// autorisation est demandée. Ils servent à l'état des discussions et aux notifications.

const dir = () => join(app.getPath('userData'), 'hooks')
const eventsDir = () => join(dir(), 'events')
const script = () => join(dir(), 'hook.sh')

// Hooks ajoutés au fichier --settings de Jarvis : ils se cumulent avec ceux de l'utilisateur.
export function claudeHooks() {
  const hook = [{ hooks: [{ type: 'command', command: JSON.stringify(script()), timeout: 10 }] }]
  return { UserPromptSubmit: hook, Stop: hook, StopFailure: hook, PermissionRequest: hook }
}

export function setupHooks(): void {
  // Restes d'une exécution précédente, et de l'ancienne conversation vocale.
  for (const d of [eventsDir(), join(app.getPath('userData'), 'voice')]) rmSync(d, { recursive: true, force: true })
  mkdirSync(eventsDir(), { recursive: true })
  writeFileSync(
    script(),
    `#!/bin/sh
# Généré par Jarvis. JARVIS_SESSION est fourni par Jarvis au lancement de Claude.
d="${dir()}"
[ -n "$JARVIS_SESSION" ] || exit 0
f="$d/events/$JARVIS_SESSION.$$"
cat > "$f.tmp" && mv "$f.tmp" "$f.json"
exit 0
`
  )
  chmodSync(script(), 0o755)
}

function toEvent(e: any): ClaudeEvent | null {
  switch (e.hook_event_name) {
    case 'UserPromptSubmit':
      return { kind: 'prompt' }
    case 'Stop':
      return { kind: 'reply', text: String(e.last_assistant_message ?? '') }
    case 'StopFailure':
      return { kind: 'error', text: String(e.last_assistant_message ?? e.error ?? '') }
    case 'PermissionRequest':
      return { kind: 'permission', text: String(e.tool_input?.questions?.[0]?.question ?? '') }
    default:
      return null
  }
}

// Transmet les événements déposés par le script, dans l'ordre, puis les efface.
export function watchHooks(onEvent: (sessionId: string, e: ClaudeEvent) => void): void {
  const drain = () => {
    const files = readdirSync(eventsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, path: join(eventsDir(), f), t: statSync(join(eventsDir(), f)).mtimeMs }))
      .sort((a, b) => a.t - b.t)
    for (const { f, path } of files) {
      let event: ClaudeEvent | null = null
      try {
        event = toEvent(JSON.parse(readFileSync(path, 'utf8')))
      } catch {
        /* événement illisible : ignoré */
      }
      unlinkSync(path)
      if (event) onEvent(f.split('.')[0], event)
    }
  }
  watch(eventsDir(), drain)
}
