import { createRoot } from 'react-dom/client'
import '../ui/tokens.css'
import { AnalyzerApp } from './AnalyzerApp'

createRoot(document.getElementById('root')!).render(<AnalyzerApp />)
