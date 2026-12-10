// Renders resources/icons/src/*.svg to the PNGs the app uses.
// Run with: npx electron scripts/build-icons.cjs
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const dir = path.join(__dirname, '..', 'resources', 'icons')
const jobs = [
  ['icon.svg', 'icon.png', 1024],
  ['logo.svg', 'logo.png', 128],
  ['tray.svg', 'trayTemplate.png', 18],
  ['tray.svg', 'trayTemplate@2x.png', 36]
]

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  // draw each SVG at 1024 px in one window, then scale down
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<html><body style="margin:0;background:transparent"><img id="i" style="display:block;width:1024px;height:1024px"></body></html>')
  for (const [src, out, size] of jobs) {
    const svg = fs.readFileSync(path.join(dir, 'src', src), 'utf8')
    const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
    await win.webContents.executeJavaScript(`new Promise((r) => { const i = document.getElementById('i'); i.onload = r; i.src = ${JSON.stringify(url)} })`)
    await new Promise((r) => setTimeout(r, 200))
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 })
    const scaled = size === 1024 ? img : img.resize({ width: size, height: size, quality: 'best' })
    fs.writeFileSync(path.join(dir, out), scaled.toPNG())
    console.log(out, scaled.getSize().width)
  }
  app.quit()
})
