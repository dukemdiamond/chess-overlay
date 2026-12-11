// Renders scripts/dmg/background.html to build/background.tiff (1x and 2x in one file, so
// the DMG window is sharp on Retina screens). The TIFF is committed; rerun this only after
// changing the page. Needs Playwright: npm i --no-save playwright && npx playwright install chromium.
// Usage: node scripts/build-dmg-background.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const page = pathToFileURL(resolve('scripts/dmg/background.html')).href
const work = mkdtempSync(join(tmpdir(), 'dmg-bg-'))
const browser = await chromium.launch()
for (const scale of [1, 2]) {
  const tab = await browser.newPage({ viewport: { width: 540, height: 380 }, deviceScaleFactor: scale })
  await tab.goto(page)
  await tab.evaluate(() => document.fonts.ready)
  await tab.screenshot({ path: join(work, scale === 1 ? 'bg.png' : 'bg@2x.png') })
  await tab.close()
}
await browser.close()
mkdirSync('build', { recursive: true })
execFileSync('tiffutil', ['-cathidpicheck', join(work, 'bg.png'), join(work, 'bg@2x.png'), '-out', 'build/background.tiff'])
rmSync(work, { recursive: true, force: true })
console.log('Wrote build/background.tiff')
