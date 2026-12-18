import { createRoot } from 'react-dom/client'
import '@xterm/xterm/css/xterm.css'
import './styles.css'
import { App } from './App'
import { setupPress } from './motion'

setupPress()
// Les styles propres à un système s'appuient sur cet attribut.
document.documentElement.dataset.platform = window.api.platform

createRoot(document.getElementById('root')!).render(<App />)
