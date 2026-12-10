import { useEffect } from 'react'
import { CaptureLoop } from './loop'

/** Hidden window that watches the screen. It has no UI. */
export function CaptureApp() {
  useEffect(() => {
    const loop = new CaptureLoop({
      report: (r) => window.api.send('capture:report', r),
      templates: (t) => window.api.send('capture:templates', t),
      error: (e) => window.api.send('capture:error', e)
    })
    return window.api.on('capture:command', (cmd) => void loop.command(cmd))
  }, [])
  return null
}
