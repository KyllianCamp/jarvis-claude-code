// Système d'exploitation, pour les raccourcis et les libellés propres à chacun.
export const MAC = window.api.platform === 'darwin'

// Raccourci tel qu'on l'écrit sur ce système (hors macOS, les raccourcis de Jarvis passent par Ctrl+Maj).
export const shortcut = (mac: string, other: string) => (MAC ? mac : other)

export const FILE_MANAGER = MAC ? 'le Finder' : 'le gestionnaire de fichiers'
