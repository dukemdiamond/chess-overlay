import { createRoot } from 'react-dom/client'
import { installTooltips } from '../ui/tooltip'
import '../ui/tokens.css'
import '../ui/ui.css'
import { AnalyzerApp } from './AnalyzerApp'

installTooltips()
createRoot(document.getElementById('root')!).render(<AnalyzerApp />)
