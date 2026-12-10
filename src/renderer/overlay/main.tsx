import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import '../ui/ui.css'
import '../ui/surfaces.css'
import { OverlayApp } from './OverlayApp'

createRoot(document.getElementById('root')!).render(<OverlayApp />)
