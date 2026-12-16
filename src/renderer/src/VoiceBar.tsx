import type { VoicePhase, VoiceState } from './voice/conversation'

export const MicIcon = () => (
  <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
    <rect x="5.5" y="1.5" width="5" height="8" rx="2.5" />
    <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" />
  </svg>
)

const LABELS: Record<VoicePhase, string> = {
  starting: 'Ouverture du micro…',
  listening: 'Je vous écoute',
  sending: 'Envoi…',
  thinking: 'Claude travaille…',
  speaking: 'Claude répond',
  waiting: 'Réponse attendue à l\'écran',
  paused: 'En pause'
}

const ACTIONS: Partial<Record<VoicePhase, string>> = {
  listening: 'Envoyer',
  speaking: 'Interrompre et parler',
  paused: 'Reprendre'
}

// Barre affichée au-dessus du terminal pendant une conversation vocale.
export function VoiceBar({ state, onAction }: { state: VoiceState; onAction: () => void }) {
  const action = ACTIONS[state.phase]
  const detail = state.note ?? state.heard
  return (
    <div className={`voice-bar ${state.phase}`} role="status">
      <span className="voice-wave" aria-hidden>
        <i /><i /><i /><i />
      </span>
      <b>{LABELS[state.phase]}</b>
      <span className="muted voice-detail" title={detail}>{detail}</span>
      {action && <button onClick={onAction}>{action}</button>}
    </div>
  )
}
