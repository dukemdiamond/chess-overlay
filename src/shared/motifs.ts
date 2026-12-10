import { Chess, type Square } from 'chess.js'
import {
  attacksFrom,
  isDefended,
  loadChess,
  materialBalance,
  opposite,
  rayPieces,
  see,
  slidingDirs,
  sqToXY,
  uciToMove,
  VALUE,
  type Placed
} from './board'
import type { Color, Motif, Score } from './types'

interface Step {
  fenBefore: string
  fenAfter: string
  san: string
  from: Square
  to: Square
  color: Color
  captured?: string
}

function replay(fen: string, uci: string[], maxPlies: number): Step[] {
  const chess = new Chess(fen)
  const steps: Step[] = []
  for (const u of uci.slice(0, maxPlies)) {
    const fenBefore = chess.fen()
    try {
      const m = chess.move(uciToMove(u))
      steps.push({
        fenBefore,
        fenAfter: chess.fen(),
        san: m.san,
        from: m.from,
        to: m.to,
        color: m.color,
        captured: m.captured
      })
    } catch {
      break
    }
  }
  return steps
}

/** Best material swing for `side` reached after one of its own moves or the opponent's reply. */
function materialSwing(startFen: string, steps: Step[], side: Color): number {
  const start = materialBalance(loadChess(startFen), side)
  let settled = 0
  for (let i = 0; i < steps.length; i++) {
    const bal = materialBalance(loadChess(steps[i].fenAfter), side) - start
    // Count a gain only once the opponent has had a chance to recapture.
    if (steps[i].color !== side || i === steps.length - 1) settled = bal
  }
  return settled
}

function isValuableTarget(chess: Chess, sq: string, attacker: Placed): boolean {
  const target = chess.get(sq as Square)
  if (!target || target.color === attacker.color) return false
  if (target.type === 'k') return true
  if (VALUE[target.type] < 3) return false
  if (VALUE[target.type] > VALUE[attacker.type]) return true
  return !isDefended(chess, sq, target.color)
}

function findFork(step: Step): Motif | null {
  const chess = loadChess(step.fenAfter)
  const piece = chess.get(step.to)
  if (!piece) return null
  const targets = attacksFrom(chess, step.to).filter((sq) => isValuableTarget(chess, sq, piece))
  if (targets.length < 2) return null
  // The forking piece shouldn't simply be lost for nothing.
  if (see(step.fenAfter, step.to, opposite(step.color)) >= VALUE[piece.type] && !targets.some((t) => chess.get(t)?.type === 'k')) {
    return null
  }
  const sorted = targets.sort((a, b) => VALUE[chess.get(b)!.type] - VALUE[chess.get(a)!.type])
  return { kind: 'fork', by: step.color, squares: [step.to, ...sorted.slice(0, 2)], fen: step.fenBefore, line: [step.san] }
}

function findPinOrSkewer(step: Step): Motif | null {
  const chess = loadChess(step.fenAfter)
  const slider = chess.get(step.to)
  if (!slider || !['b', 'r', 'q'].includes(slider.type)) return null
  for (const [dx, dy] of slidingDirs(slider.type)) {
    const [first, second] = rayPieces(chess, step.to, dx, dy)
    if (!first || !second) continue
    if (first.piece.color === slider.color || second.piece.color === slider.color) continue
    const fv = VALUE[first.piece.type]
    const sv = VALUE[second.piece.type]
    if (second.piece.type === 'k' && first.piece.type !== 'p') {
      return { kind: 'pin', by: step.color, squares: [step.to, first.sq, second.sq], fen: step.fenBefore, line: [step.san] }
    }
    if (first.piece.type === 'k' || (fv > sv && sv >= 3 && fv > VALUE[slider.type] - 1)) {
      return { kind: 'skewer', by: step.color, squares: [step.to, first.sq, second.sq], fen: step.fenBefore, line: [step.san] }
    }
    if (sv > fv && fv >= 3 && sv > VALUE[slider.type] && !isDefended(chess, first.sq, first.piece.color)) {
      return { kind: 'pin', by: step.color, squares: [step.to, first.sq, second.sq], fen: step.fenBefore, line: [step.san] }
    }
  }
  return null
}

function findDiscovered(step: Step): Motif | null {
  const before = loadChess(step.fenBefore)
  const after = loadChess(step.fenAfter)
  const [fx, fy] = sqToXY(step.from)
  for (const row of before.board()) {
    for (const p of row) {
      if (!p || p.color !== step.color || !['b', 'r', 'q'].includes(p.type) || p.square === step.from) continue
      const [px, py] = sqToXY(p.square)
      const ddx = Math.sign(fx - px)
      const ddy = Math.sign(fy - py)
      const aligned = (fx - px === 0 || fy - py === 0 || Math.abs(fx - px) === Math.abs(fy - py)) && (ddx || ddy)
      if (!aligned) continue
      if (!slidingDirs(p.type).some(([dx, dy]) => dx === ddx && dy === ddy)) continue
      const blockedBefore = rayPieces(before, p.square, ddx, ddy)[0]
      if (blockedBefore?.sq !== step.from) continue
      const hit = rayPieces(after, p.square, ddx, ddy)[0]
      if (!hit || hit.piece.color === step.color) continue
      if (hit.piece.type === 'k' || (VALUE[hit.piece.type] >= 3 && (VALUE[hit.piece.type] > VALUE[p.type] || !isDefended(after, hit.sq, hit.piece.color)))) {
        return { kind: 'discovered', by: step.color, squares: [p.square, hit.sq, step.to], fen: step.fenBefore, line: [step.san] }
      }
    }
  }
  return null
}

function findHanging(step: Step): Motif | null {
  if (!step.captured) return null
  const gain = see(step.fenBefore, step.to, step.color)
  if (gain < 1) return null
  const victim = loadChess(step.fenBefore).get(step.to)
  if (!victim) return null
  return { kind: 'hanging', by: step.color, squares: [step.to], fen: step.fenBefore, line: [step.san], value: gain }
}

export interface MotifOptions {
  /** Who should benefit from the motifs (the side the line favours). */
  by: Color
  /** Score at the end of the line, White POV; used for mate detection. */
  score?: Score
  maxPlies?: number
}

/**
 * Finds tactical motifs in an engine line, in priority order:
 * mate, fork, pin, skewer, discovered attack, hanging piece, material, none.
 */
export function detectMotifs(fen: string, uci: string[], opts: MotifOptions): Motif[] {
  const maxPlies = opts.maxPlies ?? 6
  const steps = replay(fen, uci, Math.max(maxPlies, 12))
  const found: Motif[] = []
  const sign = opts.by === 'w' ? 1 : -1

  if (opts.score && 'mate' in opts.score && opts.score.mate * sign > 0) {
    const n = Math.abs(opts.score.mate)
    found.push({ kind: 'mate', by: opts.by, squares: [], fen, line: steps.slice(0, n * 2 - 1).map((s) => s.san), value: n })
  }

  const early = steps.slice(0, Math.min(steps.length, 4)).filter((s) => s.color === opts.by)
  const swing = materialSwing(fen, steps.slice(0, maxPlies), opts.by)

  for (const step of early) {
    const fork = findFork(step)
    if (fork && swing >= 2) {
      found.push(fork)
      break
    }
  }
  for (const step of early) {
    const m = findPinOrSkewer(step)
    if (m && swing >= 1) {
      found.push(m)
      break
    }
  }
  for (const step of early) {
    const m = findDiscovered(step)
    if (m && swing >= 1) {
      found.push(m)
      break
    }
  }
  const first = steps.find((s) => s.color === opts.by)
  if (first) {
    const h = findHanging(first)
    if (h && swing >= 1) found.push(h)
  }
  if (swing >= 1) {
    found.push({ kind: 'material', by: opts.by, squares: [], fen, line: steps.slice(0, maxPlies).map((s) => s.san), value: swing })
  }
  if (!found.length) found.push({ kind: 'none', by: opts.by, squares: [], fen, line: steps.slice(0, 4).map((s) => s.san) })
  return found
}
