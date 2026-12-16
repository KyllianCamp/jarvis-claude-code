import { app, Menu, type BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { MenuAction } from '../shared/types'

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
      {
        label: app.name,
        submenu: [
          { role: 'about', label: `À propos de ${app.name}` },
          sep,
          item('Paramètres…', 'Cmd+,', 'settings'),
          sep,
          { role: 'services', label: 'Services' },
          sep,
          { role: 'hide', label: `Masquer ${app.name}` },
          { role: 'hideOthers', label: 'Masquer les autres' },
          { role: 'unhide', label: 'Tout afficher' },
          sep,
          { role: 'quit', label: `Quitter ${app.name}` }
        ]
      },
      {
        label: 'Discussion',
        submenu: [
          item('Nouvelle discussion', 'Cmd+N', 'new'),
          item('Rechercher…', 'Cmd+F', 'search'),
          sep,
          item('Discussion ouverte suivante', 'Ctrl+Tab', 'next'),
          item('Discussion ouverte précédente', 'Ctrl+Shift+Tab', 'previous'),
          item('Prochaine discussion qui vous attend', 'Cmd+J', 'waiting'),
          sep,
          item('Voir les modifications', 'Cmd+D', 'changes'),
          item('Arrêter la discussion', 'Cmd+Shift+W', 'close')
        ]
      },
      {
        label: 'Édition',
        submenu: [
          { role: 'undo', label: 'Annuler' },
          { role: 'redo', label: 'Rétablir' },
          sep,
          { role: 'cut', label: 'Couper' },
          { role: 'copy', label: 'Copier' },
          { role: 'paste', label: 'Coller' },
          { role: 'selectAll', label: 'Tout sélectionner' }
        ]
      },
      {
        label: 'Présentation',
        submenu: [
          item('Menu des projets', 'Cmd+B', 'nav'),
          sep,
          { role: 'zoomIn', label: 'Agrandir' },
          { role: 'zoomOut', label: 'Réduire' },
          { role: 'resetZoom', label: 'Taille réelle' },
          sep,
          { role: 'togglefullscreen', label: 'Plein écran' },
          // Recharger la page fermerait les terminaux affichés : réservé au développement.
          ...(app.isPackaged ? [] : ([sep, { role: 'reload' }, { role: 'toggleDevTools' }] as MenuItemConstructorOptions[]))
        ]
      },
      {
        role: 'window',
        label: 'Fenêtre',
        submenu: [
          { role: 'minimize', label: 'Placer dans le Dock' },
          { role: 'close', label: 'Fermer la fenêtre' }
        ]
      }
    ])
  )
}
