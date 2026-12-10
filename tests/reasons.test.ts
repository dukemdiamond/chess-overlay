import { describe, expect, it } from 'vitest'
import { Chess, validateFen } from 'chess.js'
import { moveReasons, reasonSentence, type Reason, type ReasonKind, type ReasonOptions } from '@shared/reasons'

/** FEN after a game from the start position; chess.js rejects any illegal move. */
function after(moves: string[]): string {
  const c = new Chess()
  for (const m of moves) c.move(m)
  return c.fen()
}

/** Checks the FEN and the move (and any line after it) are legal, then returns the reasons. */
function reasons(fen: string, san: string, opts: ReasonOptions = {}) {
  expect(validateFen(fen).ok).toBe(true)
  const c = new Chess(fen)
  expect(() => c.move(san)).not.toThrow()
  for (const m of opts.line ?? []) expect(() => c.move(m)).not.toThrow()
  return moveReasons(fen, san, opts)
}

function kinds(fen: string, san: string, opts?: ReasonOptions): ReasonKind[] {
  return reasons(fen, san, opts).map((r) => r.kind)
}

function text(fen: string, san: string, kind: ReasonKind, opts?: ReasonOptions): string | undefined {
  return reasons(fen, san, opts).find((r) => r.kind === kind)?.text
}

const START = new Chess().fen()

describe('moveReasons', () => {
  it('develops a piece from the back rank, and not a piece already out', () => {
    expect(text(START, 'Nf3', 'develops')).toBe('develops the knight')
    expect(kinds(after(['Nf3', 'e5']), 'Ng5')).not.toContain('develops')
  })

  it('takes or controls the centre, but not in an endgame', () => {
    expect(text(START, 'e4', 'centre')).toBe('occupies the centre')
    expect(text(START, 'Nf3', 'centre')).toBe('controls the centre')
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6']), 'Bc4', 'centre')).toBe('controls d5')
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4']), 'Nxd4', 'centre')).toBe('centralises the knight')
    expect(kinds('8/5k2/8/8/8/8/3P1K2/8 w - - 0 1', 'd4')).not.toContain('centre')
  })

  it('does not praise a piece that can be taken for free', () => {
    // The knight on b4 controls d5, but c3xb4 wins it.
    expect(kinds('4k3/8/2n5/8/8/2PQ4/8/4K3 b - - 0 1', 'Nb4')).toEqual([])
  })

  it('opens a diagonal with a pawn move', () => {
    expect(text(START, 'e4', 'opens-diagonal')).toBe('opens lines for the bishop and the queen')
    expect(text(START, 'd4', 'opens-diagonal')).toBe("opens the bishop's diagonal")
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']), 'c3', 'opens-diagonal')).toBe('opens a diagonal for the queen')
    expect(kinds(START, 'a3')).not.toContain('opens-diagonal')
  })

  it('castles, and says when the rooks are connected', () => {
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5']), 'O-O', 'castles')).toBe('castles and gets the king out of the centre')
    const ready = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'd6', 'Nc3', 'Nf6', 'Be3', 'Be6', 'Qd2', 'Qd7'])
    expect(text(ready, 'O-O', 'castles')).toBe('castles and connects the rooks')
  })

  it('gains a tempo on a bigger piece only when the attacker is safe', () => {
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']), 'a6', 'tempo')).toBe('gains a tempo on the bishop')
    expect(text('4k3/8/2n5/8/8/3Q4/8/4K3 b - - 0 1', 'Nb4', 'tempo')).toBe('gains a tempo on the queen')
    // Same attack on the queen, but c3xb4 takes the knight for nothing.
    expect(kinds('4k3/8/2n5/8/8/2PQ4/8/4K3 b - - 0 1', 'Nb4')).not.toContain('tempo')
    // ...d5 hits the bishop, but exd5 trades the pawn off evenly, so no tempo.
    expect(kinds(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5']), 'd5')).not.toContain('tempo')
    // Attacking an equal piece that is defended is not a tempo.
    expect(kinds('4k3/2p5/3b4/8/8/8/1N6/4K3 w - - 0 1', 'Nc4')).not.toContain('tempo')
  })

  it('attacks an undefended piece', () => {
    expect(text('4k3/8/3b4/8/8/8/1N6/4K3 w - - 0 1', 'Nc4', 'tempo')).toBe('attacks the undefended bishop on d6')
    expect(text('4k3/8/8/3b4/8/8/8/1N2K3 w - - 0 1', 'Nc3', 'tempo')).toBe('attacks the undefended bishop on d5')
  })

  it('moves an attacked piece to safety', () => {
    expect(text(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']), 'Ba4', 'saves')).toBe('moves the bishop to safety')
    expect(kinds(after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'Nf6']), 'Bc4')).not.toContain('saves')
  })

  it('defends a piece that was hanging, and not one that was safe', () => {
    const ruy = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'])
    expect(text(ruy, 'Re1', 'defends')).toBe('defends the pawn on e4')
    expect(kinds(after(['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6']), 'd3')).not.toContain('defends')
  })

  it('pins a piece to the king, and not to a pawn', () => {
    expect(text(after(['d4', 'Nf6', 'c4', 'e6', 'Nc3']), 'Bb4', 'pin')).toBe('pins the knight to the king')
    expect(kinds(after(['e4', 'e5', 'Nf3', 'Nc6']), 'Bb5')).not.toContain('pin')
  })

  it('breaks a pin', () => {
    const qgd = after(['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5'])
    expect(text(qgd, 'Be7', 'unpin')).toBe('breaks the pin on the knight')
    expect(kinds(qgd, 'c6')).not.toContain('unpin')
  })

  it('puts a rook on an open or half-open file', () => {
    expect(text('r5k1/pp3ppp/8/8/8/8/PP3PPP/4R1K1 w - - 0 1', 'Rd1', 'open-file')).toBe('puts the rook on the open d-file')
    expect(text('4k3/pp4pp/8/3p4/8/8/PP3PPP/R3K3 w - - 0 1', 'Rd1', 'open-file')).toBe('puts the rook on the half-open d-file')
    expect(kinds('r5k1/pp3ppp/8/8/8/8/PP3PPP/4R1K1 w - - 0 1', 'Rb1')).not.toContain('open-file')
  })

  it('doubles rooks and goes to the seventh', () => {
    expect(text('6k1/pp3ppp/8/8/8/8/PP2RPPP/3R2K1 w - - 0 1', 'Red2', 'doubles-rooks')).toBe('doubles the rooks on the d-file')
    expect(text('6k1/pp3ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'Rd7', 'seventh')).toBe('puts the rook on the seventh rank')
    // Nothing to hit on the seventh: no king behind it and no pawns on it.
    expect(kinds('8/8/6k1/6pp/8/8/5PPP/3R2K1 w - - 0 1', 'Rd7')).not.toContain('seventh')
  })

  it('pushes or creates a passed pawn', () => {
    expect(text('8/5k2/8/8/3P4/8/5K2/8 w - - 0 1', 'd5', 'passed-pawn')).toBe('pushes the passed d-pawn')
    expect(text('8/5k2/8/3p4/2P5/8/5K2/8 w - - 0 1', 'cxd5', 'passed-pawn')).toBe('creates a passed pawn')
    expect(kinds('8/4pk2/8/8/3P4/8/5K2/8 w - - 0 1', 'd5')).not.toContain('passed-pawn')
  })

  it('finds a knight outpost only where no pawn can chase it', () => {
    expect(text('4k3/pp3ppp/3p4/4p3/4P3/2N5/PPP2PPP/4K3 w - - 0 1', 'Nd5', 'outpost')).toBe('puts the knight on an outpost on d5')
    expect(kinds('4k3/ppp2ppp/3p4/4p3/4P3/2N5/PP3PPP/4K3 w - - 0 1', 'Nd5')).not.toContain('outpost')
  })

  it('trades when ahead, only with the recapture in the line', () => {
    const up = '3rk3/5ppp/8/8/8/8/5PPP/2NR2K1 w - - 0 1'
    expect(text(up, 'Rxd8+', 'trade', { line: ['Kxd8'] })).toBe('trades rooks while ahead in material')
    expect(kinds(up, 'Rxd8+')).not.toContain('trade')
    expect(kinds('3rk3/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'Rxd8+', { line: ['Kxd8'] })).not.toContain('trade')
  })

  it('recaptures when told so', () => {
    const fen = after(['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4'])
    expect(kinds(fen, 'Nxd4', { recapture: true })[0]).toBe('recaptures')
    expect(text(fen, 'Nxd4', 'recaptures', { recapture: true })).toBe('recaptures the pawn')
    expect(kinds(fen, 'Nxd4')).not.toContain('recaptures')
  })

  it('threatens mate, and not when there is none', () => {
    expect(text(after(['e4', 'e5', 'Bc4', 'Nc6']), 'Qh5', 'threatens-mate')).toBe('threatens Qxf7 mate')
    expect(kinds(after(['e4', 'e5', 'Bc4', 'Nc6']), 'Nc3')).not.toContain('threatens-mate')
  })

  it('clears the way to castle', () => {
    expect(kinds(after(['e4', 'e5', 'Nf3', 'Nc6']), 'Bc4')).toContain('prepares-castling')
    // The knight still sits on g1.
    expect(kinds(after(['e4', 'e5']), 'Bc4')).not.toContain('prepares-castling')
  })

  it('makes luft for a castled king, not for one that already has a square', () => {
    expect(text('6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'h3', 'luft')).toBe('gives the king an escape square on h2')
    expect(kinds('6k1/5ppp/8/8/8/8/6PP/3R2K1 w - - 0 1', 'h3')).not.toContain('luft')
    // An uncastled king on e1 isn't what luft means.
    expect(kinds(after(['Nf3', 'd5', 'b3', 'Nf6']), 'e3')).not.toContain('luft')
  })

  it('centralises the king in the endgame only', () => {
    expect(text('8/5k2/8/8/8/8/5K2/8 w - - 0 1', 'Ke3', 'king-centre')).toBe('brings the king toward the centre')
    expect(kinds('8/5k2/8/8/8/8/5K2/8 w - - 0 1', 'Kg1')).not.toContain('king-centre')
    expect(kinds('3qk3/8/8/8/8/8/5K2/3Q4 w - - 0 1', 'Ke3')).not.toContain('king-centre')
  })

  it('attacks an isolated pawn, not a supported one', () => {
    expect(text('4k3/pp4pp/8/3p4/8/8/PP3PPP/R3K3 w - - 0 1', 'Rd1', 'isolated-pawn')).toBe('attacks the isolated pawn on d5')
    expect(kinds('4k3/pp4pp/4p3/3p4/8/8/PP3PPP/R3K3 w - - 0 1', 'Rd1')).not.toContain('isolated-pawn')
  })

  it('connects the rooks and uses the long diagonal', () => {
    const italian = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'd6', 'Nc3', 'O-O', 'Be3', 'Be6'])
    expect(kinds(italian, 'Qd2')).toContain('connects-rooks')
    expect(text(after(['d4', 'Nf6', 'c4', 'g6', 'g3', 'Bg7']), 'Bg2', 'develops')).toBe('develops the bishop onto the long diagonal')
  })

  it("prepares the next move in the engine's line when this move made it possible", () => {
    expect(text(after(['Nf3', 'd5']), 'b3', 'prepares', { line: ['Nf6', 'Bb2'] })).toBe('prepares Bb2')
    // Bb2 was already possible after b3, so e3 doesn't prepare it.
    expect(kinds(after(['Nf3', 'd5', 'b3', 'Nf6']), 'e3', { line: ['e6', 'Bb2'] })).not.toContain('prepares')
  })

  it('gives check, last', () => {
    const r = kinds(after(['e4', 'e5', 'Nf3', 'd6']), 'Bb5+')
    expect(r[0]).toBe('develops')
    expect(r[r.length - 1]).toBe('check')
  })

  it('returns nothing for an illegal move', () => {
    expect(moveReasons(START, 'Nf6')).toEqual([])
  })
})

describe('reasonSentence', () => {
  it('joins two reasons into one sentence', () => {
    expect(reasonSentence(moveReasons(START, 'Nf3'))).toBe('Develops the knight and controls the centre.')
    expect(reasonSentence(moveReasons(START, 'e4'))).toBe('Occupies the centre and opens lines for the bishop and the queen.')
  })
  it('keeps one clause when joining would stack up "and"s', () => {
    const fen = after(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'd6', 'Nc3', 'Nf6', 'Be3', 'Be6', 'Qd2', 'Qd7'])
    expect(reasonSentence([...moveReasons(fen, 'O-O'), { kind: 'check', text: 'gives check' }])).toBe('Castles and connects the rooks.')
    expect(reasonSentence([])).toBe('')
  })

  it('says "it" instead of naming the same piece twice', () => {
    expect(
      reasonSentence([
        { kind: 'saves', text: 'moves the queen to safety' },
        { kind: 'centre', text: 'centralises the queen' }
      ] as Reason[])
    ).toBe('Moves the queen to safety and centralises it.')
  })

  it('notices the king stepping off the back rank while the opponent has heavy pieces', () => {
    const fen = '3q2k1/5ppp/8/8/8/7P/5PP1/3R2K1 w - - 0 1'
    expect(validateFen(fen).ok).toBe(true)
    expect(reasonSentence(moveReasons(fen, 'Kh2'))).toBe('Takes the king off the back rank.')
    // with no rook or queen left on the other side there is no back-rank danger to talk about
    expect(moveReasons('6k1/5ppp/8/8/8/7P/5PP1/3R2K1 w - - 0 1', 'Kh2').map((r) => r.kind)).not.toContain('off-back-rank')
  })
})
