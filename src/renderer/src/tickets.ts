import type { Session } from '../../shared/types'
import { ticketKeys } from '../../shared/tickets'

export const JIRA_SITE = 'https://votre-site.atlassian.net'

// Toutes les clés de ticket citées dans un texte (titre, saisie de l'utilisateur, URL…), sans doublon.
export const keysIn = (text: string): string[] => ticketKeys(text.toUpperCase())

// Tickets d'une discussion : ceux choisis explicitement, sinon les clés citées dans son titre (ou l'ancien champ unique).
export const ticketsOf = (s: Session): string[] => s.tickets ?? (s.jiraKey ? [s.jiraKey] : keysIn(s.title))

// Ouvre le ticket dans le navigateur (la fenêtre Electron redirige les liens externes vers le navigateur par défaut).
export const openTicket = (key: string) => window.open(`${JIRA_SITE}/browse/${key}`)
