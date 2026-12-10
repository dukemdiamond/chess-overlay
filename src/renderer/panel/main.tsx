import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import { PanelApp } from './PanelApp'

createRoot(document.getElementById('root')!).render(<PanelApp />)
