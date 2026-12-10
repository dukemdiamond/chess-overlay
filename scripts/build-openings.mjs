// Builds src/shared/data/openings.json from the lichess chess-openings dataset (CC0).
// Usage: node scripts/build-openings.mjs
import { writeFileSync } from 'node:fs'
import { Chess } from 'chess.js'

const BASE = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master'
const out = {}
let count = 0
for (const file of ['a', 'b', 'c', 'd', 'e']) {
  const res = await fetch(`${BASE}/${file}.tsv`)
  if (!res.ok) throw new Error(`${file}.tsv: ${res.status}`)
  const lines = (await res.text()).trim().split('\n').slice(1)
  for (const line of lines) {
    const [eco, name, pgn] = line.split('\t')
    const chess = new Chess()
    chess.loadPgn(pgn)
    const moves = chess.history()
    const walk = new Chess()
    for (const m of moves) {
      walk.move(m)
      const key = walk.fen().split(' ').slice(0, 4).join(' ')
      if (!(key in out)) out[key] = null
    }
    const epd = chess.fen().split(' ').slice(0, 4).join(' ')
    if (!out[epd] || out[epd][1].length > name.length) out[epd] = [eco, name]
    count++
  }
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)))
writeFileSync('src/shared/data/openings.json', JSON.stringify(sorted))
console.log(`${count} lines, ${Object.keys(sorted).length} positions`)
