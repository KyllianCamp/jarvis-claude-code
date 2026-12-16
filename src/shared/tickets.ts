const KEY = /\b[A-Z][A-Z0-9]+-\d+\b/g
// Un morceau d'identifiant (lien SharePoint, id de session…) peut ressembler à une clé : « …-D5C9-4097-… ».
const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi

// Clés de ticket Jira citées dans un texte, sans doublon.
export const ticketKeys = (text: string): string[] => [...new Set(text.replace(UUID, ' ').match(KEY) ?? [])]
