import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js'
import { attacksFrom, FILES, isDefended, loadChess, materialBalance, opposite, PIECE_NAME, rayPieces, see, slidingDirs, sqToXY, VALUE, xyToSq } from './board'
import type { Color } from './types'

/**
 * Plain reasons for a quiet move, in the words a coach would use: "develops the
 * knight", "gains a tempo on the queen". Each check only fires when the claim is
 * true of the position, so a move with nothing to say gets no reasons.
 */

export type ReasonKind =
  | 'promotes'
  | 'recaptures'
  | 'threatens-mate'
  | 'saves'
  | 'tempo'
  | 'pin'
  | 'unpin'
  | 'defends'
  | 'castles'
  | 'trade'
  | 'outpost'
  | 'passed-pawn'
  | 'develops'
  | 'centre'
  | 'opens-diagonal'
  | 'open-file'
  | 'doubles-rooks'
  | 'seventh'
  | 'long-diagonal'
  | 'connects-rooks'
  | 'prepares-castling'
  | 'luft'
  | 'off-back-rank'
  | 'king-centre'
  | 'isolated-pawn'
  | 'prepares'
  | 'check'

export interface Reason {
  kind: ReasonKind
  /** Clause starting with a lowercase verb and no full stop, e.g. "develops the knight". */
  text: string
}

export interface ReasonOptions {
  /** Moves in SAN that follow the move in the engine's line, starting with the reply. */
  line?: string[]
  /** The move takes back a piece the opponent just captured. */
  recapture?: boolean
}

const CENTRE = ['d4', 'e4', 'd5', 'e5'] as const
const PLURAL: Record<PieceSymbol, string> = { p: 'pawns', n: 'knights', b: 'bishops', r: 'rooks', q: 'queens', k: 'kings' }

function load(fen: string): Chess {
  try {
    return new Chess(fen)
  } catch {
    return loadChess(fen)
  }
}

/** Same position with the other side to move, or null if that side would be giving check. */
function passTurn(fen: string): Chess | null {
  const parts = fen.split(' ')
  parts[1] = parts[1] === 'w' ? 'b' : 'w'
  parts[3] = '-'
  const chess = loadChess(parts.join(' '))
  const king = findKing(chess, opposite(chess.turn() as Color))
  if (king && chess.isAttacked(king, chess.turn())) return null
  return chess
}

function findKing(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square
  return null
}

function homeRank(color: Color): number {
  return color === 'w' ? 0 : 7
}

function nonPawnMaterial(chess: Chess, color: Color): number {
  let total = 0
  for (const row of chess.board()) for (const p of row) if (p && p.color === color && p.type !== 'p' && p.type !== 'k') total += VALUE[p.type]
  return total
}

function hasQueen(chess: Chess): boolean {
  return chess.board().some((row) => row.some((p) => p?.type === 'q'))
}

/** No queens and at most a rook and a minor piece each. */
export function isEndgame(chess: Chess): boolean {
  return !hasQueen(chess) && nonPawnMaterial(chess, 'w') <= 8 && nonPawnMaterial(chess, 'b') <= 8
}

function pawnsOnFile(chess: Chess, file: number, color: Color): number[] {
  const ranks: number[] = []
  if (file < 0 || file > 7) return ranks
  for (let y = 0; y < 8; y++) {
    const p = chess.get(xyToSq(file, y))
    if (p && p.type === 'p' && p.color === color) ranks.push(y)
  }
  return ranks
}

function isPassed(chess: Chess, sq: string, color: Color): boolean {
  const [x, y] = sqToXY(sq)
  const enemy = opposite(color)
  for (const f of [x - 1, x, x + 1]) {
    for (const r of pawnsOnFile(chess, f, enemy)) if (color === 'w' ? r > y : r < y) return false
  }
  return true
}

/** The two rooks of `color` stand on their back rank with nothing between them. */
function rooksConnected(chess: Chess, color: Color): boolean {
  const y = homeRank(color)
  const rooks: number[] = []
  for (let x = 0; x < 8; x++) {
    const p = chess.get(xyToSq(x, y))
    if (p && p.type === 'r' && p.color === color) rooks.push(x)
  }
  if (rooks.length !== 2) return false
  for (let x = rooks[0] + 1; x < rooks[1]; x++) if (chess.get(xyToSq(x, y))) return false
  return true
}

/** Pieces of `color` pinned to their king or to a more valuable piece: pinned square -> pinner square. */
function pinnedPieces(chess: Chess, color: Color): Map<string, string> {
  const out = new Map<string, string>()
  for (const row of chess.board()) {
    for (const s of row) {
      if (!s || s.color === color || !['b', 'r', 'q'].includes(s.type)) continue
      for (const [dx, dy] of slidingDirs(s.type)) {
        const [first, second] = rayPieces(chess, s.square, dx, dy)
        if (!first || !second || first.piece.color !== color || second.piece.color !== color) continue
        if (first.piece.type === 'k' || first.piece.type === 'p') continue
        if (second.piece.type === 'k' || VALUE[second.piece.type] > VALUE[first.piece.type]) out.set(first.sq, s.square)
      }
    }
  }
  return out
}

/** Mating moves for the side to move (chess.js marks them with '#' in SAN). */
function mateInOne(chess: Chess): string[] {
  return chess.moves().filter((m) => m.endsWith('#'))
}

function canCastle(chess: Chess, side: 'k' | 'q'): boolean {
  try {
    return chess.moves({ verbose: true }).some((m) => (side === 'k' ? m.isKingsideCastle() : m.isQueensideCastle()))
  } catch {
    return false
  }
}

function centreDistance(sq: string): number {
  const [x, y] = sqToXY(sq)
  return Math.max(Math.abs(x - 3.5), Math.abs(y - 3.5))
}

function stripMarks(san: string): string {
  return san.replace(/[+#]$/, '')
}

/**
 * Every reason that holds for `san` played from `fen`, most telling first.
 * Returns [] when the move is illegal or nothing applies.
 */
export function moveReasons(fen: string, san: string, opts: ReasonOptions = {}): Reason[] {
  const before = load(fen)
  const after = load(fen)
  let move: Move
  try {
    move = after.move(san)
  } catch {
    return []
  }
  const fenAfter = after.fen()
  const me = move.color as Color
  const them = opposite(me)
  const type = (move.promotion ?? move.piece) as PieceSymbol
  const name = PIECE_NAME[type]
  const to = move.to
  const [tx, ty] = sqToXY(to)
  const [fx, fy] = sqToXY(move.from)
  const home = homeRank(me)
  const forward = me === 'w' ? 1 : -1
  const isCastle = move.isKingsideCastle() || move.isQueensideCastle()
  const capture = Boolean(move.captured)
  const endgame = isEndgame(before)
  const safe = see(fenAfter, to, them) <= 0
  const reasons: Reason[] = []
  const add = (kind: ReasonKind, text: string) => reasons.push({ kind, text })

  // Promotion.
  if (move.promotion) add('promotes', `promotes to a ${PIECE_NAME[move.promotion]}`)

  // Recapture (only known when the caller passes it).
  if (opts.recapture && move.captured) add('recaptures', `recaptures the ${PIECE_NAME[move.captured]}`)

  // Threatens mate: given a free move, the mover would mate, and couldn't before.
  if (!after.inCheck() && !after.isGameOver()) {
    const again = passTurn(fenAfter)
    if (again) {
      const mates = mateInOne(again)
      if (mates.length && !mateInOne(load(fen)).length) add('threatens-mate', `threatens ${stripMarks(mates[0])} mate`)
    }
  }

  // Moves a piece that was en prise to a safe square.
  if (!capture && type !== 'p' && type !== 'k' && see(fen, move.from, them) > 0 && safe) {
    add('saves', `moves the ${name} to safety`)
  }

  // Tempo: the moved piece attacks something that has to be answered, and taking
  // the attacker either isn't possible or loses material.
  const untouchable = after.attackers(to, them).length === 0 || see(fenAfter, to, them) < 0
  if (untouchable && type !== 'k') {
    const old = new Set(type === move.piece ? attacksFrom(before, move.from) : [])
    let bestTarget: { sq: Square; type: PieceSymbol; loose: boolean } | null = null
    for (const sq of attacksFrom(after, to)) {
      const t = after.get(sq)
      if (!t || t.color !== them || t.type === 'k' || t.type === 'p' || old.has(sq)) continue
      const higher = VALUE[t.type] > VALUE[type]
      const loose = !higher && !isDefended(after, sq, them) && see(fenAfter, sq, me) > 0
      if (!higher && !loose) continue
      // A pinned or trapped piece can't move away, so that's not a tempo.
      if (!after.inCheck() && after.moves({ square: sq }).length === 0) continue
      if (!bestTarget || VALUE[t.type] > VALUE[bestTarget.type]) bestTarget = { sq, type: t.type, loose }
    }
    if (bestTarget) {
      add(
        'tempo',
        bestTarget.loose
          ? `attacks the undefended ${PIECE_NAME[bestTarget.type]} on ${bestTarget.sq}`
          : `gains a tempo on the ${PIECE_NAME[bestTarget.type]}`
      )
    }
  }

  // Pins an enemy piece to the king or to something worth more.
  if (safe && ['b', 'r', 'q'].includes(type)) {
    const oldPins = pinnedPieces(before, them)
    const newPins = pinnedPieces(after, them)
    for (const [pinned, pinner] of newPins) {
      if (pinner !== to || oldPins.get(pinned) === move.from) continue
      const behind = rayPieces(after, to, Math.sign(sqToXY(pinned)[0] - tx), Math.sign(sqToXY(pinned)[1] - ty))[1]
      add('pin', `pins the ${PIECE_NAME[after.get(pinned as Square)!.type]} to the ${PIECE_NAME[behind.piece.type]}`)
      break
    }
  }

  // Breaks a pin on one of the mover's pieces that stays put.
  {
    const oldPins = pinnedPieces(before, me)
    const newPins = pinnedPieces(after, me)
    for (const sq of oldPins.keys()) {
      if (sq === move.from || newPins.has(sq)) continue
      const p = after.get(sq as Square)
      if (!p || p.color !== me) continue
      add('unpin', `breaks the pin on the ${PIECE_NAME[p.type]}`)
      break
    }
  }

  // Defends a piece that was en prise, with the piece just moved.
  let defended: string | null = null
  if (!capture) {
    for (const row of before.board()) {
      for (const p of row) {
        if (!p || p.color !== me || p.type === 'k' || p.square === move.from) continue
        if (see(fen, p.square, them) <= 0 || see(fenAfter, p.square, them) > 0) continue
        if (!after.attackers(p.square, me).includes(to)) continue
        defended = p.square
        add('defends', `defends the ${PIECE_NAME[p.type]} on ${p.square}`)
        break
      }
      if (reasons.some((r) => r.kind === 'defends')) break
    }
  }

  // Castling.
  if (isCastle) add('castles', rooksConnected(after, me) ? 'castles and connects the rooks' : 'castles and gets the king out of the centre')

  // Trades equal pieces while ahead, when the engine line shows the recapture.
  if (capture && !opts.recapture && move.captured && move.captured !== 'p' && type !== 'p' && type !== 'k' && opts.line?.length) {
    const reply = (() => {
      try {
        return load(fenAfter).move(opts.line[0])
      } catch {
        return null
      }
    })()
    if (reply && reply.to === to && VALUE[move.captured] === VALUE[type] && materialBalance(before, me) >= 2) {
      add('trade', `trades ${move.captured === type ? PLURAL[type] : 'pieces'} while ahead in material`)
    }
  }

  // Knight outpost: on the opponent's half, backed by a pawn, and no enemy pawn can ever hit it.
  if (type === 'n' && safe) {
    const rel = me === 'w' ? ty : 7 - ty
    const backed = [tx - 1, tx + 1].some((x) => {
      const y = ty - forward
      if (x < 0 || x > 7 || y < 0 || y > 7) return false
      const p = after.get(xyToSq(x, y))
      return p?.type === 'p' && p.color === me
    })
    const chasers = [tx - 1, tx + 1].some((x) => pawnsOnFile(after, x, them).some((r) => (me === 'w' ? r > ty : r < ty)))
    if (rel >= 3 && rel <= 5 && backed && !chasers) add('outpost', `puts the knight on an outpost on ${to}`)
  }

  // Passed pawns.
  if (type === 'p' && !move.promotion && isPassed(after, to, me)) {
    const wasPassed = !capture && isPassed(before, move.from, me)
    add('passed-pawn', wasPassed ? `pushes the passed ${FILES[tx]}-pawn` : 'creates a passed pawn')
  }

  // Development: a knight or bishop leaves the back rank.
  const develops = (type === 'n' || type === 'b') && fy === home && ty !== home && !capture
  const longDiagonal = type === 'b' && !capture && ['b2', 'g2', 'b7', 'g7'].includes(to) && (me === 'w' ? ty === 1 : ty === 6)
  if (develops) add('develops', longDiagonal ? 'develops the bishop onto the long diagonal' : `develops the ${name}`)

  // The centre, outside the endgame. Only pawns and minor pieces "control" it;
  // a rook or queen looking down a file at d4 isn't what a coach means.
  if (!endgame && type !== 'k' && safe) {
    const inCentre = (CENTRE as readonly string[]).includes(to)
    if (inCentre && type === 'p') add('centre', 'occupies the centre')
    else if (inCentre) add('centre', `centralises the ${name}`)
    else if (type === 'p' || type === 'n' || type === 'b') {
      const old = new Set(type === move.piece ? attacksFrom(before, move.from) : [])
      const fresh = attacksFrom(after, to).filter((sq) => (CENTRE as readonly string[]).includes(sq) && !old.has(sq))
      const controls = fresh.filter((sq) => after.get(sq)?.color !== me)
      const supports = fresh.filter((sq) => {
        const p = after.get(sq)
        return p?.color === me && p.type === 'p' && sq !== defended
      })
      if (controls.length >= 2) add('centre', 'controls the centre')
      else if (controls.length === 1) add('centre', `controls ${controls[0]}`)
      else if (supports.length === 1) add('centre', `supports the pawn on ${supports[0]}`)
    }
  }

  // A pawn move that opens a diagonal for a bishop or queen behind it.
  if (move.piece === 'p') {
    const freed: PieceSymbol[] = []
    for (const row of before.board()) {
      for (const p of row) {
        if (!p || p.color !== me || (p.type !== 'b' && p.type !== 'q')) continue
        for (const [dx, dy] of slidingDirs('b')) {
          if (rayPieces(before, p.square, dx, dy)[0]?.sq !== move.from) continue
          const reach = (c: Chess) => {
            const [x0, y0] = sqToXY(p.square)
            let n = 0
            for (let x = x0 + dx, y = y0 + dy; x >= 0 && x < 8 && y >= 0 && y < 8; x += dx, y += dy) {
              n++
              if (c.get(xyToSq(x, y))) break
            }
            return n
          }
          if (reach(after) - reach(before) >= 2) freed.push(p.type)
        }
      }
    }
    const bishops = freed.filter((t) => t === 'b').length
    const queen = freed.includes('q')
    if (bishops && queen) add('opens-diagonal', 'opens lines for the bishop and the queen')
    else if (bishops > 1) add('opens-diagonal', 'opens diagonals for both bishops')
    else if (bishops) add('opens-diagonal', "opens the bishop's diagonal")
    else if (queen) add('opens-diagonal', 'opens a diagonal for the queen')
  }

  // Rooks: open files, doubling, the seventh rank.
  if (type === 'r' && !isCastle) {
    if (fx !== tx && safe) {
      const mine = pawnsOnFile(after, tx, me).length
      const theirs = pawnsOnFile(after, tx, them).length
      if (!mine) add('open-file', `puts the rook on the ${theirs ? 'half-open' : 'open'} ${FILES[tx]}-file`)
      for (const dy of [1, -1]) {
        const first = rayPieces(after, to, 0, dy)[0]
        if (first && first.piece.color === me && first.piece.type === 'r') {
          add('doubles-rooks', `doubles the rooks on the ${FILES[tx]}-file`)
          break
        }
      }
    }
    const seventh = me === 'w' ? 6 : 1
    if (ty === seventh && fy !== seventh && safe) {
      const king = findKing(after, them)
      const kingBehind = king && sqToXY(king)[1] === (me === 'w' ? 7 : 0)
      const pawns = FILES.split('').some((_, x) => pawnsOnFile(after, x, them).includes(seventh))
      if (kingBehind || pawns) add('seventh', 'puts the rook on the seventh rank')
    }
  }

  // Bishop to the long diagonal (already said when it's also a developing move).
  if (longDiagonal && !develops && safe) add('long-diagonal', 'puts the bishop on the long diagonal')

  // Rooks connected by a move other than castling.
  if (!isCastle && rooksConnected(after, me) && !rooksConnected(before, me)) add('connects-rooks', 'connects the rooks')

  // Clears the last piece out of the way of castling.
  if (!isCastle) {
    const again = passTurn(fenAfter)
    if (again) {
      for (const side of ['k', 'q'] as const) {
        const path = me === 'w' ? (side === 'k' ? ['f1', 'g1'] : ['b1', 'c1', 'd1']) : side === 'k' ? ['f8', 'g8'] : ['b8', 'c8', 'd8']
        if (path.includes(move.from) && canCastle(again, side) && !canCastle(load(fen), side)) {
          add('prepares-castling', 'clears the way to castle')
          break
        }
      }
    }
  }

  // Luft: a pawn step that gives a castled, boxed-in king a square off the back rank.
  if (move.piece === 'p' && !capture && Math.abs(ty - fy) === 1) {
    const king = findKing(before, me)
    if (king) {
      const [kx, ky] = sqToXY(king)
      const flight = (c: Chess) =>
        [kx - 1, kx, kx + 1].some((x) => {
          if (x < 0 || x > 7) return false
          const sq = xyToSq(x, ky + forward)
          return !c.get(sq) && !c.isAttacked(sq, them)
        })
      if (ky === home && (kx <= 2 || kx >= 5) && Math.abs(fx - kx) <= 1 && fy === home + forward && !flight(before) && flight(after) && !after.isAttacked(move.from, them)) {
        add('luft', `gives the king an escape square on ${move.from}`)
      }
    }
  }

  // The king steps up off the back rank, so a rook or queen can't mate it there.
  if (type === 'k' && !isCastle && !before.inCheck() && !capture && fy === home && ty === home + forward) {
    const heavy = before.board().flat().some((p) => p && p.color === them && (p.type === 'r' || p.type === 'q'))
    if (heavy) add('off-back-rank', 'takes the king off the back rank')
  }

  // King activity in the endgame.
  if (type === 'k' && endgame && !isCastle && !before.inCheck() && !capture && centreDistance(to) < centreDistance(move.from)) {
    add('king-centre', 'brings the king toward the centre')
  }

  // Attacks an isolated pawn with a piece that can't be taken.
  if (type !== 'p' && type !== 'k' && safe) {
    const old = new Set(type === move.piece ? attacksFrom(before, move.from) : [])
    for (const sq of attacksFrom(after, to)) {
      const p = after.get(sq)
      if (!p || p.type !== 'p' || p.color !== them || old.has(sq)) continue
      const [px] = sqToXY(sq)
      if (!pawnsOnFile(after, px - 1, them).length && !pawnsOnFile(after, px + 1, them).length) {
        add('isolated-pawn', `attacks the isolated pawn on ${sq}`)
        break
      }
    }
  }

  // From the engine line: our next move was impossible before this one and possible after it.
  if (opts.line && opts.line.length >= 2 && !reasons.some((r) => r.kind === 'prepares-castling')) {
    try {
      const play = load(fenAfter)
      play.move(opts.line[0])
      const next = play.move(opts.line[1])
      const again = passTurn(fenAfter)
      const legal = (c: Chess) => c.moves({ verbose: true }).some((m) => m.from === next.from && m.to === next.to)
      if (again && next.from !== to && !legal(load(fen)) && legal(again)) {
        add(next.isKingsideCastle() || next.isQueensideCastle() ? 'prepares-castling' : 'prepares', next.san.startsWith('O-O') ? 'prepares to castle' : `prepares ${stripMarks(next.san)}`)
      }
    } catch {
      // line doesn't replay from here
    }
  }

  if (move.san.endsWith('+')) add('check', 'gives check')

  return reasons
}

/** "Develops the knight and controls e5." from up to two reasons; '' when there are none. */
export function reasonSentence(reasons: Reason[], max = 2): string {
  const picked = reasons.slice(0, max).map((r) => r.text)
  if (!picked.length) return ''
  // "castles and connects the rooks and gives check" reads badly: keep the first clause alone.
  const clauses = picked[0].includes(' and ') ? picked.slice(0, 1) : picked
  // "moves the queen to safety and centralises the queen": the second mention becomes "it"
  if (clauses.length === 2) {
    const named = clauses[0].match(/\bthe (king|queen|rook|bishop|knight|pawn)\b/)?.[0]
    if (named && clauses[1].endsWith(` ${named}`)) clauses[1] = `${clauses[1].slice(0, -named.length)}it`
  }
  const text = clauses.join(' and ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}
