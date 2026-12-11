import { describe, expect, it } from 'vitest'
import { Chess } from 'chess.js'
import { GameTracker, fenFromPlacement, type TrackerEvent } from '@shared/tracker'
import { START_FEN, START_PLACEMENT, placementFromFen } from '@shared/board'

function placements(sans: string[], from = START_FEN): string[] {
  const c = new Chess(from)
  return sans.map((s) => {
    c.move(s)
    return placementFromFen(c.fen())
  })
}

/** Pushes each placement twice (a stable reading) and collects events. */
function feed(t: GameTracker, ps: string[], times = 2): TrackerEvent[] {
  const out: TrackerEvent[] = []
  for (const p of ps) for (let i = 0; i < times; i++) out.push(...t.push(p))
  return out
}

const moves = (ev: TrackerEvent[]) => ev.filter((e) => e.type === 'move').map((e) => (e as { san: string }).san)

describe('GameTracker', () => {
  it('waits for a stable start, then records moves', () => {
    const t = new GameTracker()
    expect(t.push(START_PLACEMENT)).toEqual([])
    expect(t.push(START_PLACEMENT)).toEqual([{ type: 'new-game', fen: START_FEN, gap: false }])
    const ev = feed(t, placements(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']))
    expect(moves(ev)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'])
    expect(t.ucis).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5'])
    expect(t.ply).toBe(5)
  })

  it('ignores a single noisy frame', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    const noisy = START_PLACEMENT.replace('P', '.')
    expect(t.push(noisy)).toEqual([])
    expect(moves(feed(t, placements(['d4'])))).toEqual(['d4'])
  })

  it('handles castling, en passant and promotion', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    const line = ['e4', 'd5', 'e5', 'f5', 'exf6', 'Nc6', 'fxg7', 'Bf5', 'gxh8=Q', 'Qd7', 'Nf3', 'O-O-O', 'Bc4', 'e6', 'O-O']
    expect(moves(feed(t, placements(line)))).toEqual(line)
  })

  it('picks the right promotion piece', () => {
    const fen = '8/P7/8/8/8/8/8/k6K w - - 0 1'
    const t = new GameTracker({ lostFrames: 2, lostMs: 0 })
    feed(t, [placementFromFen(fen)])
    const ev = feed(t, placements(['a8=N', 'Kb2'], fen))
    expect(moves(ev)).toEqual(['a8=N', 'Kb2'])
  })

  it('catches two moves seen in one frame', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    const ps = placements(['e4', 'c5', 'Nf3', 'd6'])
    const ev = feed(t, [ps[0], ps[2], ps[3]])
    expect(moves(ev)).toEqual(['e4', 'c5', 'Nf3', 'd6'])
  })

  it('follows a takeback, and a takeback followed by a new move', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    const ps = placements(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'])
    feed(t, ps)
    // undo Nf6
    expect(feed(t, [ps[4]])).toEqual([{ type: 'takeback', toPly: 5 }])
    // undo back to after Nc6 and play Qxf7+ instead of Bc4 Nf6
    const alt = placements(['e4', 'e5', 'Qh5', 'Nc6', 'Qxf7+'])
    const ev = feed(t, [alt[4]])
    expect(ev[0]).toEqual({ type: 'takeback', toPly: 4 })
    expect(moves(ev)).toEqual(['Qxf7+'])
    expect(t.ply).toBe(5)
  })

  it('starts a new game when the start position comes back', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5', 'Nf3', 'Nc6']))
    const ev = feed(t, [START_PLACEMENT])
    expect(ev).toEqual([{ type: 'new-game', fen: START_FEN, gap: false }])
    expect(t.ply).toBe(0)
  })

  it('treats the start position early in a game as a takeback', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4']))
    expect(feed(t, [START_PLACEMENT])).toEqual([{ type: 'takeback', toPly: 0 }])
  })

  it('joins a game in progress once a move shows whose turn it is', () => {
    const t = new GameTracker({ lostFrames: 3, lostMs: 0 })
    const c = new Chess()
    for (const s of ['d4', 'd5', 'c4', 'e6', 'Nc3']) c.move(s)
    const mid = placementFromFen(c.fen())
    expect(feed(t, [mid], 3)).toEqual([{ type: 'lost' }])
    c.move('Nf6')
    const ev = feed(t, [placementFromFen(c.fen())])
    expect(ev[0]).toMatchObject({ type: 'new-game', gap: true })
    expect((ev[0] as { fen: string }).fen.split(' ')[1]).toBe('b')
    expect(moves(ev)).toEqual(['Nf6'])
  })

  it('loses track after an unexplained jump and recovers', () => {
    const t = new GameTracker({ lostFrames: 4, lostMs: 0 })
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5']))
    const c = new Chess()
    for (const s of ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6']) c.move(s)
    expect(feed(t, [placementFromFen(c.fen())], 2)).toEqual([])
    expect(feed(t, [placementFromFen(c.fen())], 2)).toEqual([{ type: 'lost' }])
    expect(t.started).toBe(false)
    c.move('Nc3')
    expect(moves(feed(t, [placementFromFen(c.fen())]))).toEqual(['Nc3'])
  })
  it('recovers from an unexplained jump even when a square flickers', () => {
    const t = new GameTracker({ lostFrames: 6, lostMs: 0 })
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5']))
    const c = new Chess()
    for (const s of ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6']) c.move(s)
    const real = placementFromFen(c.fen())
    // every other frame one empty square reads as a pawn
    const flick = real.slice(0, 40) + 'p' + real.slice(41)
    const ev: TrackerEvent[] = []
    for (let i = 0; i < 8; i++) ev.push(...t.push(i % 2 ? flick : real))
    expect(ev).toEqual([{ type: 'lost' }])
    c.move('Nc3')
    expect(moves(feed(t, [placementFromFen(c.fen())]))).toEqual(['Nc3'])
  })

  it('does not lose track while a dragged piece is held still', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5']))
    // knight lifted off g1 and held over f3's neighbor: not a legal position change
    const held = placementFromFen('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKB1R w KQkq - 0 2')
    const t0 = 1_000_000
    for (let i = 0; i < 20; i++) expect(t.push(held, t0 + i * 100)).toEqual([])
    expect(t.started).toBe(true)
    // the piece lands: exactly one move, no takeback
    expect(feed(t, placements(['e4', 'e5', 'Nf3']).slice(-1)).map((e) => e.type)).toEqual(['move'])
    expect(t.ply).toBe(3)
  })

  it('keeps following when one square is misread for the rest of the game', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4']))
    // from here on the h8 rook reads as empty, as a stuck highlight might cause
    const spoil = (p: string) => p.slice(0, 7) + '.' + p.slice(8)
    const later = placements(['e4', 'c5', 'Nf3', 'd6', 'Nc3', 'Nf6', 'Bc4', 'e6']).slice(1).map(spoil)
    const ev = feed(t, later, 3)
    expect(moves(ev)).toEqual(['c5', 'Nf3', 'd6', 'Nc3', 'Nf6', 'Bc4', 'e6'])
    expect(ev.some((e) => e.type === 'lost')).toBe(false)
  })

  it('does not accept a near reading whose moved piece is misread', () => {
    const t = new GameTracker({ lostMs: 60_000 })
    feed(t, [START_PLACEMENT])
    // e2 empty and e4 empty: no move's own squares match, so nothing is guessed
    const odd = START_PLACEMENT.slice(0, 52) + '.' + START_PLACEMENT.slice(53, 62) + '.' + START_PLACEMENT.slice(63)
    expect(moves(feed(t, [odd], 6))).toEqual([])
    expect(t.ply).toBe(0)
  })

  it('loses track once an unexplained position stays for a while', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    const odd = placementFromFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1')
    const t0 = 1_000_000
    expect(t.push(odd, t0)).toEqual([])
    for (let i = 1; i < 10; i++) t.push(odd, t0 + i * 100)
    expect(t.push(odd, t0 + 2600)).toEqual([{ type: 'lost' }])
  })
})

describe('GameTracker with squares hidden by our own windows', () => {
  /** Hides the top rank from file c across, like our bar lying over the board. */
  const hideTop = (p: string) => p.slice(0, 2) + '??????' + p.slice(8)

  it('starts and records moves while part of the top rank is hidden', () => {
    const t = new GameTracker()
    expect(feed(t, [hideTop(START_PLACEMENT)])).toEqual([{ type: 'new-game', fen: START_FEN, gap: false }])
    const ev = feed(t, placements(['e4', 'e5', 'Nf3', 'Nf6', 'Bc4']).map(hideTop))
    expect(moves(ev)).toEqual(['e4', 'e5', 'Nf3', 'Nf6', 'Bc4'])
  })

  it('waits when the only change is under the hidden squares', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O']))
    // 7...Be7 changes only f8 and e7; with f8 hidden the move still shows on e7
    const after = placements(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O', 'Be7'])
    expect(moves(feed(t, [hideTop(after[7])]))).toEqual(['Be7'])
  })

  it('does not guess when hidden squares allow two moves', () => {
    const t = new GameTracker()
    feed(t, [START_PLACEMENT])
    feed(t, placements(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O']))
    // Black castles: e8, g8, h8 and f8 are all hidden, so the board can't tell
    // castling from a king or rook move on the back rank
    const castled = placements(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O', 'Be7', 'd3', 'O-O'])
    feed(t, [hideTop(castled[7]), hideTop(castled[8])])
    expect(t.ply).toBe(9)
    expect(moves(feed(t, [hideTop(castled[9])], 6))).toEqual([])
    // once the bar moves away, the move is found
    expect(moves(feed(t, [castled[9]]))).toEqual(['O-O'])
  })
})

describe('fenFromPlacement', () => {
  it('fills castling rights from the piece placement', () => {
    expect(fenFromPlacement(START_PLACEMENT, 'w')).toBe(START_FEN)
    const p = placementFromFen('r3k3/8/8/8/8/8/8/4K2R w - - 0 1')
    expect(fenFromPlacement(p, 'b')).toBe('r3k3/8/8/8/8/8/8/4K2R b Kq - 0 1')
  })

  it('rejects a side to move that leaves the other king in check', () => {
    const p = placementFromFen('4k3/8/8/8/8/8/8/4KR2 w - - 0 1')
    const check = placementFromFen('4k3/8/8/8/8/8/8/4R1K1 w - - 0 1')
    expect(fenFromPlacement(check, 'w')).toBeNull()
    expect(fenFromPlacement(check, 'b')).not.toBeNull()
    expect(fenFromPlacement(p, 'w')).not.toBeNull()
  })
})
