import type { Session } from '../../shared/types'
import { ticketKeys } from '../../shared/tickets'

// Réglés dans .env (voir .env.example).
const JIRA_SITE = (import.meta.env.JARVIS_JIRA_URL ?? '').trim().replace(/\/+$/, '')
export const TICKET_EXAMPLE = (import.meta.env.JARVIS_TICKET_EXAMPLE ?? '').trim() || 'ABC-123'

// Toutes les clés de ticket citées dans un texte (titre, saisie de l'utilisateur, URL…), sans doublon.
export const keysIn = (text: string): string[] => ticketKeys(text.toUpperCase())

// Tickets d'une discussion : ceux choisis explicitement, sinon les clés citées dans son titre (ou l'ancien champ unique).
export const ticketsOf = (s: Session): string[] => s.tickets ?? (s.jiraKey ? [s.jiraKey] : keysIn(s.title))

// Sans adresse Jira, les tickets restent affichés mais sans lien.
export const ticketUrl = (key: string) => (/^https?:\/\//.test(JIRA_SITE) ? `${JIRA_SITE}/browse/${encodeURIComponent(key)}` : undefined)
