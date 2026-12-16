import { execFile, spawn, type ChildProcess } from 'child_process'
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Dictation } from '../shared/types'

// Conversation vocale : Claude Code sait écouter (/voice) mais pas parler. Jarvis lit ses réponses à voix haute.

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
