import type { Terminal } from '@xterm/xterm'
import type { ClaudeEvent } from '../../../shared/types'
import { readScreen, type Screen } from './screen'
import { speakable } from './speakable'
import { readVoicePrefs } from './prefs'

export type VoicePhase = 'starting' | 'listening' | 'sending' | 'thinking' | 'speaking' | 'waiting' | 'paused'
export interface VoiceState {
  phase: VoicePhase
  note?: string // précision affichée (raison d'une pause, autorisation demandée…)
  heard?: string // ce que Claude Code a compris jusqu'ici
}

const SILENCE_MS = 1800 // sans nouveau mot pendant ce temps : la phrase est finie
const NOTHING_HEARD_MS = 20_000 // le micro ne reste pas ouvert si personne ne parle
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

// Enchaîne écoute → envoi → réponse lue → écoute, dans une discussion ouverte.
// L'écoute passe par la dictée de Claude Code : Jarvis simule la touche Espace et suit le texte reconnu à l'écran.
export class VoiceConversation {
  private run = 0 // change à chaque étape : une étape dépassée s'arrête d'elle-même
  // Arrête la dictée : pour envoyer, pour abandonner, ou parce que l'utilisateur s'est mis à écrire.
  private release: ((how: 'send' | 'cancel' | 'typing') => void) | null = null
  private finish = false // « Envoyer » : ne pas attendre le silence
  private phase: VoicePhase = 'starting'
  private off: (() => void)[] = []

  constructor(
    private id: string,
    private term: Terminal,
    private onState: (s: VoiceState) => void
  ) {}

  async start() {
    const keys = this.term.onKey(({ key }) => this.onUserKey(key))
    this.off = [window.api.onClaudeEvent((id, e) => id === this.id && this.onEvent(e)), () => keys.dispose()]
    this.set('starting')
    const run = this.run
    await window.api.setVoiceActive(this.id, true)
    if (run !== this.run) return
    // Claude travaille déjà : on lira sa réponse, puis on écoutera.
    if (readScreen(this.term)?.busy) this.set('thinking')
    else this.listen()
  }

  stop() {
    this.run++
    this.letGo()
    this.off.forEach((f) => f())
    this.off = []
    window.api.stopSpeaking()
    window.api.setVoiceActive(this.id, false)
  }

  // Bouton principal de la barre, selon l'étape en cours.
  action() {
    if (this.phase === 'listening') this.finish = true
    else if (this.phase === 'speaking' || this.phase === 'paused') this.listen()
  }

  private set(phase: VoicePhase, extra: Omit<VoiceState, 'phase'> = {}): number {
    this.phase = phase
    this.onState({ phase, ...extra })
    return ++this.run
  }

  private letGo(how: 'send' | 'cancel' | 'typing' = 'cancel') {
    this.release?.(how)
    this.release = null
  }

  private pause(note: string, how: 'cancel' | 'typing' = 'cancel') {
    this.letGo(how)
    this.set('paused', { note })
  }

  private async onEvent(e: ClaudeEvent) {
    // Une tâche de fond qui se termine pendant que l'utilisateur parle ne doit pas lui couper la parole.
    const talking = this.phase === 'listening' || (this.phase === 'sending' && e.kind !== 'prompt')
    if (talking) return
    if (e.kind === 'prompt') {
      window.api.stopSpeaking()
      this.letGo()
      this.set('thinking')
    } else if (e.kind === 'reply') this.say(speakable(e.text ?? ''), 'speaking')
    else if (e.kind === 'permission') {
      // Demande réglée d'elle-même (la zone de saisie est restée affichée) : rien à annoncer.
      const run = this.run
      await sleep(800)
      if (run !== this.run || readScreen(this.term)) return
      const question = e.tool === 'AskUserQuestion' ? speakable(e.text ?? '') : ''
      this.say(question ? `${question}\nRépondez à l'écran.` : 'J\'ai besoin de votre accord, à l\'écran.', 'waiting')
    } else this.pause(`Claude a rencontré une erreur${e.text ? ` : ${e.text}` : ''}`)
  }

  // Frappe au clavier : l'utilisateur reprend la main.
  private onUserKey(key: string) {
    if (this.phase === 'speaking') {
      window.api.stopSpeaking()
      this.pause('Lecture interrompue')
    } else if (this.phase === 'listening' || this.phase === 'starting') this.pause('Vous écrivez au clavier', 'typing')
    else if (this.phase === 'waiting') {
      window.api.stopSpeaking()
      this.set('thinking')
    } else if (this.phase === 'thinking' && (key === '\x1b' || key === '\x03')) this.pause('Claude a été interrompu')
  }

  private async say(text: string, phase: 'speaking' | 'waiting') {
    const run = this.set(phase)
    const { voice, rate } = readVoicePrefs()
    if (text) await window.api.speak(text, voice, rate)
    if (run !== this.run || phase === 'waiting') return
    await sleep(250) // laisse la fin de la voix s'éteindre avant d'ouvrir le micro
    if (run === this.run) this.listen()
  }

  private async listen() {
    window.api.stopSpeaking()
    this.letGo()
    const run = this.set('starting')
    const stale = () => run !== this.run
    const dictation = await window.api.getDictation()
    if (stale()) return
    if (!dictation.enabled) return this.pause('Activez d\'abord la dictée : tapez /voice dans la discussion')

    // La zone de saisie doit être affichée et vide : une espace tapée ailleurs pourrait valider un menu.
    let screen: Screen | null = null
    for (let t = 0; t < 15_000; t += 100) {
      screen = readScreen(this.term)
      if (screen && screen.dictation === 'idle') break
      await sleep(100)
      if (stale()) return
    }
    if (!screen) return this.pause('La zone de saisie n\'est pas affichée')
    if (screen.text && !screen.hint) return this.pause('Un message est déjà en cours de saisie')

    const placeholder = screen.text
    const heardIn = (s: Screen) => (s.text === placeholder || /^Try "/.test(s.text) ? '' : s.text)
    const press = () => window.api.writePty(this.id, ' ')
    press()
    if (dictation.mode === 'hold') {
      const repeat = setInterval(press, 40)
      this.release = () => clearInterval(repeat)
    } else
      this.release = (how) => {
        // Le second appui envoie le message ; Échap l'abandonne. Une frappe arrête déjà la dictée.
        if (how === 'typing' || readScreen(this.term)?.dictation !== 'recording') return
        window.api.writePty(this.id, how === 'send' ? ' ' : '\x1b')
      }

    this.finish = false
    const began = Date.now()
    let opened = 0 // moment où l'écoute a réellement commencé
    let heard = ''
    let changed = began
    for (;;) {
      await sleep(100)
      if (stale()) return
      const s = readScreen(this.term)
      const now = Date.now()
      if (!s) return this.pause('Réponse attendue à l\'écran')
      if (!opened) {
        if (s.dictation === 'recording') {
          opened = changed = now
          this.phase = 'listening'
          this.onState({ phase: 'listening' })
        } else if (now - began > 5000) {
          this.letGo()
          if (!s.text) window.api.writePty(this.id, '\x15') // efface les espaces tapées pour rien
          return this.pause('La dictée n\'a pas démarré : vérifiez /voice et l\'accès au micro')
        }
        continue
      }
      const text = heardIn(s)
      if (text !== heard) {
        heard = text
        changed = now
        this.onState({ phase: 'listening', heard })
      }
      if (this.finish || (heard && now - changed > SILENCE_MS)) break
      if (!heard && now - opened > NOTHING_HEARD_MS) return this.pause('Je n\'ai rien entendu')
      if (s.dictation !== 'recording' && now - changed > 1000) break // la dictée s'est arrêtée d'elle-même
    }

    // Fin de phrase : on relâche, on attend la transcription définitive, puis on valide.
    this.letGo('send')
    const sending = this.set('sending', { heard })
    let last = heard
    let stable = 0
    for (let t = 0; t < 10_000 && stable < 4; t += 100) {
      await sleep(100)
      if (sending !== this.run) return // déjà parti (envoi automatique de /voice)
      const s = readScreen(this.term)
      if (!s) return this.pause('Réponse attendue à l\'écran')
      stable = s.dictation === 'idle' && s.text === last ? stable + 1 : 0
      last = s.text
      screen = s
    }
    if (stable < 4) return this.pause('La transcription n\'a pas abouti')
    if (!heardIn(screen)) return this.pause('Je n\'ai pas compris')
    window.api.writePty(this.id, '\r')
    await sleep(6000)
    if (sending === this.run) this.pause('Le message n\'est pas parti : vérifiez la saisie')
  }
}
