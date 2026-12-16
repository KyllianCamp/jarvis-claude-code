import { app } from 'electron'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, watch, writeFileSync } from 'fs'
import { join } from 'path'
import type { ClaudeEvent } from '../shared/types'

// Les hooks de Claude Code préviennent Jarvis quand un message part, quand une réponse est prête ou quand une
// autorisation est demandée. Ils servent à l'état des discussions, aux notifications et à la conversation vocale.

const dir = () => join(app.getPath('userData'), 'hooks')
const eventsDir = () => join(dir(), 'events')
const voiceDir = () => join(dir(), 'voice') // un fichier par discussion en conversation vocale
const script = () => join(dir(), 'hook.sh')

const VOICE_INSTRUCTIONS = `L'utilisateur te parle à voix haute (message dicté, donc parfois mal transcrit) et ta réponse finale sera lue par une synthèse vocale.
Réponds comme à l'oral : quelques phrases courtes, l'essentiel d'abord, sans titre, liste, tableau ni bloc de code sauf demande explicite.
N'énonce pas de chemins ni d'URL : dis plutôt qu'ils sont à l'écran. Le travail demandé, lui, reste inchangé.
`

// Hooks ajoutés au fichier --settings de Jarvis : ils se cumulent avec ceux de l'utilisateur.
export function claudeHooks() {
  const run = (arg = '') => [{ hooks: [{ type: 'command', command: `${JSON.stringify(script())} ${arg}`.trim(), timeout: 10 }] }]
  return { UserPromptSubmit: run('prompt'), Stop: run(), StopFailure: run(), PermissionRequest: run() }
}

export function setupHooks(): void {
  // Restes d'une exécution précédente (dont l'ancien dossier « voice »).
  for (const d of [eventsDir(), voiceDir(), join(app.getPath('userData'), 'voice')]) rmSync(d, { recursive: true, force: true })
  mkdirSync(eventsDir(), { recursive: true })
  mkdirSync(voiceDir(), { recursive: true })
  writeFileSync(join(dir(), 'voice.txt'), VOICE_INSTRUCTIONS)
  writeFileSync(
    script(),
    `#!/bin/sh
# Généré par Jarvis. JARVIS_SESSION est fourni par Jarvis au lancement de Claude.
d="${dir()}"
[ -n "$JARVIS_SESSION" ] || exit 0
f="$d/events/$JARVIS_SESSION.$$"
cat > "$f.tmp" && mv "$f.tmp" "$f.json"
if [ "$1" = prompt ] && [ -f "$d/voice/$JARVIS_SESSION" ]; then cat "$d/voice.txt"; fi
exit 0
`
  )
  chmodSync(script(), 0o755)
}

export function setVoiceActive(sessionId: string, on: boolean): void {
  const file = join(voiceDir(), sessionId)
  if (on) writeFileSync(file, '')
  else rmSync(file, { force: true })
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
      return { kind: 'permission', tool: String(e.tool_name ?? ''), text: String(e.tool_input?.questions?.[0]?.question ?? '') }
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
