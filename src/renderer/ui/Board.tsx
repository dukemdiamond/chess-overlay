import { useMemo, type CSSProperties } from 'react'
import { Chessboard, type Arrow } from 'react-chessboard'
import { GradeBadge } from './GradeBadge'
import type { Color, Grade } from '@shared/types'

export interface BoardProps {
  id: string
  fen: string
  orientation: Color
  lastMove?: { from: string; to: string } | null
  badge?: { square: string; grade: Grade } | null
  arrows?: Arrow[]
  draggable?: boolean
  onMove?: (from: string, to: string, piece: string) => boolean
  animationMs?: number
  showNotation?: boolean
}

const LIGHT = '#ebecd0'
const DARK = '#779556'
const HIGHLIGHT = 'rgba(255, 255, 51, 0.45)'

export function Board(props: BoardProps) {
  const { lastMove, badge } = props
  const squareStyles = useMemo(() => {
    const s: Record<string, CSSProperties> = {}
    if (lastMove) {
      s[lastMove.from] = { background: HIGHLIGHT }
      s[lastMove.to] = { background: HIGHLIGHT }
    }
    return s
  }, [lastMove])

  return (
    <div className="board-wrap">
      <Chessboard
        options={{
          id: props.id,
          position: props.fen,
          boardOrientation: props.orientation === 'w' ? 'white' : 'black',
          arrows: props.arrows ?? [],
          allowDrawingArrows: true,
          allowDragging: Boolean(props.draggable),
          animationDurationInMs: props.animationMs ?? 160,
          showNotation: props.showNotation ?? true,
          lightSquareStyle: { backgroundColor: LIGHT },
          darkSquareStyle: { backgroundColor: DARK },
          squareStyles,
          onPieceDrop: ({ piece, sourceSquare, targetSquare }) =>
            targetSquare && props.onMove ? props.onMove(sourceSquare, targetSquare, piece.pieceType) : false,
          squareRenderer: ({ square, children }) => (
            <div style={{ width: '100%', height: '100%', position: 'relative', ...squareStyles[square] }}>
              {children}
              {badge && badge.square === square ? (
                <span className="board-badge">
                  <GradeBadge grade={badge.grade} size={22} />
                </span>
              ) : null}
            </div>
          )
        }}
      />
    </div>
  )
}
