import { useEffect, useRef, useState } from 'react'

const PAD = { top: 12, right: 16, bottom: 26, left: 44 }

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = Math.max(1, max - min)
  const raw = span / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v)
  return out
}

function monthTicks(t0: number, t1: number, maxTicks: number): number[] {
  const out: number[] = []
  const d = new Date(t0)
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  d.setMonth(d.getMonth() + 1)
  while (d.getTime() <= t1) {
    out.push(d.getTime())
    d.setMonth(d.getMonth() + 1)
  }
  const every = Math.ceil(out.length / maxTicks)
  return out.filter((_, i) => i % every === 0)
}

const fmtDay = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

/** One rating line over time, with a crosshair and tooltip on hover. */
export function RatingChart({ points, label }: { points: { t: number; rating: number }[]; label: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  const height = 220

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))))
    ro.observe(el)
    return () => ro.disconnect()
    // the empty state renders a different element, so observe again when that flips
  }, [points.length < 2])

  if (points.length < 2) {
    return (
      <div className="cc-chart" ref={box}>
        <div className="cc-chart-empty">Not enough rated {label.toLowerCase()} games in this period to draw a line.</div>
      </div>
    )
  }

  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const ratings = points.map((p) => p.rating)
  const lo = Math.min(...ratings)
  const hi = Math.max(...ratings)
  const padY = Math.max(10, (hi - lo) * 0.1)
  const y0 = lo - padY
  const y1 = hi + padY
  const w = width - PAD.left - PAD.right
  const h = height - PAD.top - PAD.bottom
  const x = (t: number) => PAD.left + ((t - t0) / Math.max(1, t1 - t0)) * w
  const y = (r: number) => PAD.top + (1 - (r - y0) / (y1 - y0)) * h
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.rating).toFixed(1)}`).join('')
  const yTicks = niceTicks(y0, y1)
  const xTicks = monthTicks(t0, t1, Math.floor(w / 70))

  const onMove = (e: React.MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const mx = e.clientX - rect.left + PAD.left
    let best = 0
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(x(points[i].t) - mx) < Math.abs(x(points[best].t) - mx)) best = i
    }
    setHover(best)
  }

  const hp = hover === null ? null : points[hover]
  const tipLeft = hp ? Math.min(Math.max(x(hp.t) - 70, 0), width - 140) : 0

  return (
    <div className="cc-chart" ref={box}>
      <svg width={width} height={height} role="img" aria-label={`${label} rating over time`}>
        {yTicks.map((v) => (
          <g key={v}>
            <line className="cc-grid" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
            <text className="cc-axis" x={PAD.left - 8} y={y(v)} dy="0.35em" textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} className="cc-axis" x={x(t)} y={height - 8} textAnchor="middle">
            {new Date(t).toLocaleDateString(undefined, { month: 'short' })}
          </text>
        ))}
        <path className="cc-line" d={d} />
        {hp ? (
          <>
            <line className="cc-cross" x1={x(hp.t)} x2={x(hp.t)} y1={PAD.top} y2={PAD.top + h} />
            <circle className="cc-dot" cx={x(hp.t)} cy={y(hp.rating)} r={4.5} />
          </>
        ) : null}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={w}
          height={h}
          fill="transparent"
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        />
      </svg>
      {hp ? (
        <div className="cc-tip" style={{ left: tipLeft }}>
          <strong>{hp.rating}</strong>
          <span>{fmtDay(hp.t)}</span>
        </div>
      ) : null}
    </div>
  )
}
