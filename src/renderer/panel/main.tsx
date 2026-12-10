import { createRoot } from 'react-dom/client'
import { installTooltips } from '../ui/tooltip'
import '../ui/tokens.css'
import '../ui/ui.css'
import '../ui/surfaces.css'
import { PanelApp } from './PanelApp'

installTooltips()
createRoot(document.getElementById('root')!).render(<PanelApp />)
