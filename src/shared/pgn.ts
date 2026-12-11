import { Chess } from 'chess.js'
import { GRADE_LABEL, GRADE_NAG } from './grading'
import { START_FEN } from './board'
import { formatScore } from './winprob'
import type { GameDetail, GameResult } from './types'

export interface ParsedGame {
  headers: Record<string, string>
  initialFen: string
  ucis: string[]
  /** Position after the last move. */
  finalFen: string
  result: GameResult
}

/** Splits text holding one or more PGN games. */
export function splitPgn(text: string): string[] {
  const norm = text.replace(/\r\n?/g, '\n').trim()
  if (!norm) return []
  const parts: string[] = []
  let current: string[] = []
  let seenMoves = false
  for (const line of norm.split('\n')) {
    const isHeader = /^\s*\[\w+\s+".*"\]\s*$/.test(line)
    if (isHeader && seenMoves) {
      parts.push(current.join('\n'))
      current = []
      seenMoves = false
    }
    if (!isHeader && line.trim()) seenMoves = true
    current.push(line)
  }
  if (current.join('').trim()) parts.push(current.join('\n'))
  return parts
}

function toResult(r: string | undefined): GameResult {
  return r === '1-0' || r === '0-1' || r === '1/2-1/2' ? r : '*'
}

/** Parses every game in the text. Throws with the game number if one is invalid. */
export function parsePgn(text: string): ParsedGame[] {
  return splitPgn(text).map((chunk, i) => {
    const chess = new Chess()
    try {
      chess.loadPgn(chunk)
    } catch (e) {
      throw new Error(`Game ${i + 1}: ${(e as Error).message}`)
    }
    const headers = chess.getHeaders() as Record<string, string>
    const history = chess.history({ verbose: true })
    const initialFen = history[0]?.before ?? headers['FEN'] ?? START_FEN
    return {
      headers,
      initialFen,
      ucis: history.map((m) => m.from + m.to + (m.promotion ?? '')),
      finalFen: chess.fen(),
      result: toResult(headers['Result'])
    }
  })
}

function pgnDate(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`
}

/** PGN with grades as NAGs and explanations as comments. */
export function buildPgn(game: Pick<GameDetail, 'initialFen' | 'moves' | 'result' | 'startedAt' | 'white' | 'black' | 'openingName'>, annotate = true): string {
  const chess = new Chess(game.initialFen)
  const headers: [string, string][] = [
    ['Event', 'Rooky game'],
    ['Site', 'Screen'],
    ['Date', pgnDate(game.startedAt)],
    ['White', game.white ?? '?'],
    ['Black', game.black ?? '?'],
    ['Result', game.result]
  ]
  if (game.initialFen !== START_FEN) {
    headers.push(['SetUp', '1'], ['FEN', game.initialFen])
  }
  if (game.openingName) headers.push(['Opening', game.openingName])
  for (const [k, v] of headers) chess.setHeader(k, v)
  for (const m of game.moves) {
    chess.move(m.san)
    if (annotate) {
      const nag = GRADE_NAG[m.grade]
      const text = `${nag ? '' : `[${GRADE_LABEL[m.grade]}] `}${formatScore(m.evalAfter)} ${m.explanation}`.trim()
      chess.setComment(text)
    }
  }
  let pgn = chess.pgn()
  if (annotate) {
    // chess.js has no NAG API; insert them after each graded SAN.
    const parts = pgn.split(/(\{[^}]*\})/)
    let moveIdx = 0
    pgn = parts
      .map((part) => {
        if (part.startsWith('{')) return part
        return part.replace(/(\d+\.(?:\.\.)?\s*)?([^\s{}]+)/g, (all, num: string | undefined, tok: string) => {
          if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok) || /^\d+\.+$/.test(tok) || tok.startsWith('[')) return all
          const m = game.moves[moveIdx]
          if (!m || m.san !== tok) return all
          moveIdx++
          const nag = GRADE_NAG[m.grade]
          return `${num ?? ''}${tok}${nag ? ` ${nag}` : ''}`
        })
      })
      .join('')
  }
  if (!/(1-0|0-1|1\/2-1\/2|\*)\s*$/.test(pgn)) pgn = `${pgn} ${game.result}`
  return pgn
}
