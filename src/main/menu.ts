import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { MenuAction } from '../shared/types'

const MAC = process.platform === 'darwin'

// Raccourci selon le système. Hors macOS, Ctrl seul appartient au terminal (Ctrl+C interrompt Claude,
// Ctrl+D, Ctrl+F…) : les raccourcis de Jarvis y passent par Ctrl+Maj.
const keys = (mac: string, other: string) => (MAC ? mac : other)

// Menu de l'application. Les raccourcis propres à Jarvis passent par ici : le terminal ne peut pas les intercepter.
export function setupMenu(getWin: () => BrowserWindow | null) {
  const item = (label: string, accelerator: string, action: MenuAction): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => {
      const win = getWin()
      win?.show()
      win?.webContents.send('menu:action', action)
    }
  })
  const sep: MenuItemConstructorOptions = { type: 'separator' }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      MAC
        ? {
        label: app.name,
        submenu: [
          { role: 'about', label: `À propos de ${app.name}` },
          sep,
          item('Paramètres…', keys('Cmd+,', 'Ctrl+,'), 'settings'),
          sep,
          { role: 'services', label: 'Services' },
          sep,
          { role: 'hide', label: `Masquer ${app.name}` },
          { role: 'hideOthers', label: 'Masquer les autres' },
          { role: 'unhide', label: 'Tout afficher' },
          sep,
          { role: 'quit', label: `Quitter ${app.name}` }
        ]
      }
        : {
            label: 'Fichier',
            submenu: [item('Paramètres…', keys('Cmd+,', 'Ctrl+,'), 'settings'), sep, { role: 'about', label: `À propos de ${app.name}` }, sep, { role: 'quit', label: 'Quitter', accelerator: 'Ctrl+Q' }]
          },
      {
        label: 'Discussion',
        submenu: [
          item('Nouvelle discussion', keys('Cmd+N', 'Ctrl+Shift+N'), 'new'),
          item('Rechercher…', keys('Cmd+F', 'Ctrl+Shift+F'), 'search'),
          item('Chercher dans la discussion…', keys('Cmd+G', 'Ctrl+Shift+G'), 'find'),
          sep,
          item('Discussion ouverte suivante', 'Ctrl+Tab', 'next'),
          item('Discussion ouverte précédente', 'Ctrl+Shift+Tab', 'previous'),
          item('Prochaine discussion qui vous attend', keys('Cmd+J', 'Ctrl+Shift+J'), 'waiting'),
          sep,
          item('Côte à côte', keys('Cmd+E', 'Ctrl+Shift+E'), 'beside'),
          item('Voir les modifications', keys('Cmd+D', 'Ctrl+Shift+D'), 'changes'),
          item('Arrêter la discussion', keys('Cmd+Shift+W', 'Ctrl+Shift+W'), 'close')
        ]
      },
      {
        label: 'Édition',
        // Hors macOS, Ctrl+C, Ctrl+V… vont au terminal (Ctrl+C interrompt Claude) ; les champs de texte les gèrent
        // d'eux-mêmes. Dans le terminal, copier et coller passent par Ctrl+Maj+C et Ctrl+Maj+V.
        submenu: (
          [
            { role: 'undo', label: 'Annuler' },
            { role: 'redo', label: 'Rétablir' },
            sep,
            { role: 'cut', label: 'Couper' },
            { role: 'copy', label: 'Copier' },
            { role: 'paste', label: 'Coller' },
            { role: 'selectAll', label: 'Tout sélectionner' }
          ] as MenuItemConstructorOptions[]
        ).map((i) => (MAC || i.type === 'separator' ? i : { ...i, registerAccelerator: false }))
      },
      {
        label: 'Présentation',
        submenu: [
          item('Menu des projets', keys('Cmd+B', 'Ctrl+Shift+B'), 'nav'),
          sep,
          // Hors macOS, Ctrl+0, Ctrl+- et Ctrl++ restent au terminal : le zoom passe par le menu.
          { role: 'zoomIn', label: 'Agrandir', registerAccelerator: MAC },
          { role: 'zoomOut', label: 'Réduire', registerAccelerator: MAC },
          { role: 'resetZoom', label: 'Taille réelle', registerAccelerator: MAC },
          sep,
          { role: 'togglefullscreen', label: 'Plein écran' },
          // Recharger et inspecter la page : réservé au développement.
          ...(app.isPackaged ? [] : ([sep, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
        ]
      },
      {
        role: 'window',
        label: 'Fenêtre',
        submenu: [
          // Hors macOS, Ctrl+M (Entrée) et Ctrl+W (effacer un mot) restent au terminal.
          { role: 'minimize', label: MAC ? 'Placer dans le Dock' : 'Réduire', registerAccelerator: MAC },
          { role: 'close', label: 'Fermer la fenêtre', registerAccelerator: MAC }
        ]
      }
    ])
  )
}
