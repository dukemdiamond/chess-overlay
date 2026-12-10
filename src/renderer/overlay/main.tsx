import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import { OverlayApp } from './OverlayApp'

createRoot(document.getElementById('root')!).render(<OverlayApp />)
