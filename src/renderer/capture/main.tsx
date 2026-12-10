import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import { CaptureApp } from './CaptureApp'

createRoot(document.getElementById('root')!).render(<CaptureApp />)
