// Downloads the official Stockfish release binary for this platform into
// resources/stockfish/<platform>-<arch>/. Stockfish is GPL-3 and kept separate
// from this MIT project; its licence is copied next to the binary.
// Usage: node scripts/fetch-stockfish.mjs [platform] [arch]
import { mkdirSync, mkdtempSync, readdirSync, statSync, copyFileSync, chmodSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'

const TAG = 'sf_19'
const platform = process.argv[2] ?? process.platform
const arch = process.argv[3] ?? process.arch

const ASSETS = {
  'darwin-arm64': 'stockfish-macos-universal.tar.gz',
  // The x86_64 half of 19's universal mac binary hangs before answering "uci" (seen under
  // Rosetta), so Intel Macs get 18's AVX2 build. Every Mac that runs macOS 12 has AVX2.
  'darwin-x64': ['sf_18', 'stockfish-macos-x86-64-avx2.tar'],
  'linux-x64': 'stockfish-linux-x86-64-universal.tar.gz',
  'linux-arm64': 'stockfish-linux-arm64-universal.tar.gz',
  'win32-x64': 'stockfish-windows-x86-64-universal.zip',
  'win32-arm64': 'stockfish-windows-arm64-universal.zip'
}

const key = `${platform}-${arch}`
const [tag, asset] = Array.isArray(ASSETS[key]) ? ASSETS[key] : [TAG, ASSETS[key]]
if (!asset) {
  console.error(`No Stockfish build listed for ${key}`)
  process.exit(1)
}

const url = `https://github.com/official-stockfish/Stockfish/releases/download/${tag}/${asset}`
const work = mkdtempSync(join(tmpdir(), 'stockfish-'))
const archive = join(work, asset)
console.log(`Downloading ${url}`)
const res = await fetch(url)
if (!res.ok) throw new Error(`download failed: ${res.status}`)
writeFileSync(archive, Buffer.from(await res.arrayBuffer()))
execFileSync('tar', ['-xf', archive, '-C', work])

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}
const files = walk(work)
const exe = platform === 'win32' ? '.exe' : ''
const binary = files
  .filter((f) => /stockfish[^/\\]*$/i.test(f) && !f.endsWith(asset) && (exe ? f.endsWith(exe) : !/\.(txt|md|tar|gz|zip)$/i.test(f)))
  .sort((a, b) => statSync(b).size - statSync(a).size)[0]
const licence = files.find((f) => /Copying\.txt$/i.test(f))
if (!binary) throw new Error('binary not found in archive')

const dest = join('resources', 'stockfish', key)
mkdirSync(dest, { recursive: true })
const out = join(dest, `stockfish${exe}`)
// The macOS release is a fat x86_64 + arm64 binary. Keep only the slice this build runs.
const fat = platform === 'darwin' && execFileSync('lipo', ['-archs', binary]).toString().trim().includes(' ')
if (fat) {
  execFileSync('lipo', [binary, '-thin', arch === 'x64' ? 'x86_64' : arch, '-output', out])
} else {
  copyFileSync(binary, out)
}
if (!exe) chmodSync(out, 0o755)
if (licence) copyFileSync(licence, join(dest, 'COPYING.txt'))
rmSync(work, { recursive: true, force: true })
console.log(`Installed ${out}`)
