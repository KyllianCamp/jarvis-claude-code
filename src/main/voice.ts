import { app, type BrowserWindow } from 'electron'
import { execFile, spawn, type ChildProcess } from 'child_process'
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, watch, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Dictation, VoiceEvent } from '../shared/types'

// Conversation vocale : Claude Code sait écouter (/voice) mais pas parler. Ses hooks préviennent Orbit quand un
// message part, quand une réponse est prête ou quand une autorisation est demandée ; Orbit lit alors à voix haute.

const dir = () => join(app.getPath('userData'), 'voice')
const eventsDir = () => join(dir(), 'events')
const activeDir = () => join(dir(), 'active') // un fichier par discussion en conversation vocale
const script = () => join(dir(), 'hook.sh')

const INSTRUCTIONS = `L'utilisateur te parle à voix haute (message dicté, donc parfois mal transcrit) et ta réponse finale sera lue par une synthèse vocale.
Réponds comme à l'oral : quelques phrases courtes, l'essentiel d'abord, sans titre, liste, tableau ni bloc de code sauf demande explicite.
N'énonce pas de chemins ni d'URL : dis plutôt qu'ils sont à l'écran. Le travail demandé, lui, reste inchangé.
`

// Hooks ajoutés au fichier --settings d'Orbit : ils se cumulent avec ceux de l'utilisateur.
// Le script sort aussitôt si la discussion n'est pas en conversation vocale.
export function voiceHooks() {
  const run = (arg = '') => [{ hooks: [{ type: 'command', command: `${JSON.stringify(script())} ${arg}`.trim(), timeout: 10 }] }]
  return { UserPromptSubmit: run('prompt'), Stop: run(), StopFailure: run(), PermissionRequest: run() }
}

export function setupVoice(): void {
  // Restes d'une exécution précédente : aucune conversation n'est active au démarrage.
  rmSync(eventsDir(), { recursive: true, force: true })
  rmSync(activeDir(), { recursive: true, force: true })
  mkdirSync(eventsDir(), { recursive: true })
  mkdirSync(activeDir(), { recursive: true })
  writeFileSync(join(dir(), 'instructions.txt'), INSTRUCTIONS)
  writeFileSync(
    script(),
    `#!/bin/sh
# Généré par Orbit. ORBIT_SESSION est fourni par Orbit au lancement de Claude.
d="${dir()}"
[ -n "$ORBIT_SESSION" ] && [ -f "$d/active/$ORBIT_SESSION" ] || exit 0
f="$d/events/$ORBIT_SESSION.$$"
cat > "$f.tmp" && mv "$f.tmp" "$f.json"
if [ "$1" = prompt ]; then cat "$d/instructions.txt"; fi
exit 0
`
  )
  chmodSync(script(), 0o755)
}

function toEvent(e: any): VoiceEvent | null {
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

// Transmet à la fenêtre les événements déposés par le script, dans l'ordre, puis les efface.
export function watchVoice(getWin: () => BrowserWindow | null): void {
  const drain = () => {
    const files = readdirSync(eventsDir())
      .filter((f) => f.endsWith('.json'))
      .map((f) => ({ f, path: join(eventsDir(), f), t: statSync(join(eventsDir(), f)).mtimeMs }))
      .sort((a, b) => a.t - b.t)
    for (const { f, path } of files) {
      try {
        const event = toEvent(JSON.parse(readFileSync(path, 'utf8')))
        const win = getWin()
        if (event && win && !win.isDestroyed()) win.webContents.send('voice:event', f.split('.')[0], event)
      } catch {
        /* événement illisible : ignoré */
      }
      unlinkSync(path)
    }
  }
  watch(eventsDir(), drain)
}

export function setVoiceActive(sessionId: string, on: boolean): void {
  const file = join(activeDir(), sessionId)
  if (on) writeFileSync(file, '')
  else rmSync(file, { force: true })
}

// Réglage /voice de l'utilisateur : le geste à simuler dépend du mode (maintenir ou appuyer).
export function readDictation(): Dictation {
  try {
    const s = JSON.parse(readFileSync(join(homedir(), '.claude', 'settings.json'), 'utf8'))
    return { enabled: !!(s.voice?.enabled ?? s.voiceEnabled), mode: s.voice?.mode === 'tap' ? 'tap' : 'hold' }
  } catch {
    return { enabled: false, mode: 'hold' }
  }
}

// Voix françaises installées sur le Mac (la voix du système est proposée à part).
export function listVoices(): Promise<string[]> {
  return new Promise((resolve) =>
    execFile('say', ['-v', '?'], (err, out) => {
      if (err) return resolve([])
      const names = out.split('\n').flatMap((l) => {
        const m = /^(.+?)\s+([a-z]{2,3}_\w+)\s+#/.exec(l)
        return m && m[2].startsWith('fr') ? [m[1]] : []
      })
      resolve([...new Set(names)])
    })
  )
}

let speaking: ChildProcess | null = null

// Lit un texte avec la synthèse vocale de macOS. Se termine à la fin de la lecture : true si elle est allée au bout.
export function speak(text: string, voice: string, rate: number): Promise<boolean> {
  stopSpeaking()
  return new Promise((resolve) => {
    const child = spawn('say', [...(voice ? ['-v', voice] : []), '-r', String(rate), '-f', '-'], { stdio: ['pipe', 'ignore', 'ignore'] })
    speaking = child
    const end = (ok: boolean) => {
      if (speaking === child) speaking = null
      resolve(ok)
    }
    child.on('error', () => end(false))
    child.on('exit', (code) => end(code === 0))
    child.stdin.on('error', () => {}) // lecture interrompue pendant l'envoi du texte
    child.stdin.end(text)
  })
}

export function stopSpeaking(): void {
  speaking?.kill()
  speaking = null
}
