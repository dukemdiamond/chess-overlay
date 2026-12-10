import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import '../ui/ui.css'
import '../ui/surfaces.css'
import { BarApp } from './BarApp'

createRoot(document.getElementById('root')!).render(<BarApp />)
