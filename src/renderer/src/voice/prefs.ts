// Réglages de la voix qui lit les réponses, mémorisés sur ce Mac.
export interface VoicePrefs {
  voice: string // '' = voix du système
  rate: number // mots par minute
}

const DEFAULTS: VoicePrefs = { voice: '', rate: 190 }

export function readVoicePrefs(): VoicePrefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('voice') ?? '{}') }
  } catch {
    return DEFAULTS
  }
}

export function saveVoicePrefs(p: VoicePrefs) {
  try {
    localStorage.setItem('voice', JSON.stringify(p))
  } catch {
    /* stockage indisponible */
  }
}
