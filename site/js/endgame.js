/* The end of the page: a chessboard that runs to the horizon. As you scroll past the
   footer, it slides up off the scene, rank after rank of pieces rises onto the board,
   squares light up, and Rooky stands up front.

   Same mechanics as a "reveal" footer: the scene is pinned to the bottom of the screen
   under the footer, and a spacer after it gives the scroll room to play the animation. */

const NS = 'http://www.w3.org/2000/svg'
const W = 1440
const H = 480
const HORIZON = 150
const K = 330 // perspective scale: screen y = HORIZON + K / z
const S = 0.25 // one square, in world units
const Z0 = 0.8 // nearest row
const ROWS = 26
const LIT_GROUPS = 8

const clamp = (v) => Math.min(1, Math.max(0, v))

function rng(seed) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

const rowZ = (r) => Z0 + r * S
const proj = (x, z) => [W / 2 + (x * K) / z, HORIZON + K / z]
const px = (n) => Math.round(n * 10) / 10

/** Dark squares and the lit squares, as path data. Square c in a row spans [(c-0.5)S, (c+0.5)S]. */
function boardPaths(rand) {
  let dark = ''
  const lit = Array.from({ length: LIT_GROUPS }, () => '')
  for (let r = 0; r < ROWS; r++) {
    const z0 = rowZ(r)
    const z1 = rowZ(r + 1)
    const half = Math.ceil(((W / 2 + 60) * z1) / K / S) + 1
    for (let c = -half; c <= half; c++) {
      const [ax, ay] = proj((c - 0.5) * S, z0)
      const [bx] = proj((c + 0.5) * S, z0)
      const [cx, cy] = proj((c + 0.5) * S, z1)
      const [dx] = proj((c - 0.5) * S, z1)
      if (bx < -20 || ax > W + 20) continue
      const d = `M${px(ax)} ${px(ay)}L${px(bx)} ${px(ay)}L${px(cx)} ${px(cy)}L${px(dx)} ${px(cy)}Z`
      if ((r + c) % 2 === 0) dark += d
      // lit squares thin out toward the horizon and stay off the middle, where Rooky stands
      else if (r > 1 && Math.abs(c) > 1 && rand() < 0.2 * (1 - r / ROWS)) lit[Math.floor(rand() * LIT_GROUPS)] += d
    }
  }
  return { dark, lit }
}

const BACK_RANK = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r']

// Pieces by layer, far to near: [row, columns, piece or a function of the column]
const LAYERS = [
  { row: 19, cols: range(-30, 30).filter((c) => c % 2 === 0), piece: () => 'p', size: 1.3, appear: 0 },
  { row: 14, cols: range(-22, 21), piece: (c) => BACK_RANK[((c % 8) + 8) % 8], size: 1.45, appear: 0.1 },
  { row: 9, cols: [-13, -10, -7, 6, 9, 12], piece: (c, i) => 'bqrnkb'[i], size: 2.1, appear: 0.22 },
  { row: 5, cols: [-8, -5, 5, 8], piece: (c, i) => 'kpqr'[i], size: 2.2, appear: 0.34 },
  { row: 1, cols: [-6, 6], piece: (c, i) => 'rn'[i], size: 2.3, appear: 0.46 }
]
const ROOKY = { row: 1, appear: 0.6, size: 2.5 }

function range(a, b) {
  const out = []
  for (let i = a; i <= b; i++) out.push(i)
  return out
}

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  parent?.append(e)
  return e
}

/** Draws the board, the pieces and Rooky into the scene's SVG. Returns the parts that animate. */
function draw(svg) {
  const rand = rng(7)
  const { dark, lit } = boardPaths(rand)
  const defs = el('defs', {}, svg)
  const [, floorTop] = proj(0, rowZ(ROWS))
  // the far rows fade into the dark instead of stopping at a hard edge
  const fog = el('linearGradient', { id: 'gg-fog', gradientUnits: 'userSpaceOnUse', x1: 0, y1: floorTop, x2: 0, y2: floorTop + 110 }, defs)
  el('stop', { offset: 0, 'stop-color': 'var(--gg-bg)', 'stop-opacity': 1 }, fog)
  el('stop', { offset: 0.35, 'stop-color': 'var(--gg-bg)', 'stop-opacity': 0.6 }, fog)
  el('stop', { offset: 1, 'stop-color': 'var(--gg-bg)', 'stop-opacity': 0 }, fog)

  el('rect', { class: 'gg-floor', x: 0, y: px(floorTop), width: W, height: H - floorTop + 200 }, svg)
  el('path', { class: 'gg-dark', d: dark }, svg)
  const litEls = lit.map((d) => el('path', { class: 'gg-lit', d, opacity: 0 }, svg))
  el('rect', { x: 0, y: px(floorTop), width: W, height: 110, fill: 'url(#gg-fog)' }, svg)

  const layerEls = LAYERS.map((layer, li) => {
    const g = el('g', { class: `gg-layer gg-l${li}` }, svg)
    const z = rowZ(layer.row) + S / 2
    const h = (layer.size * K * S) / z
    layer.cols.forEach((c, i) => {
      const [x, y] = proj(c * S, z)
      if (x < -h || x > W + h) return
      // the piece art stands on y = 39.5 of its 45-unit box
      el('use', { href: `#gp-${layer.piece(c, i)}`, x: px(x - h / 2), y: px(y - (h * 39.5) / 45), width: px(h), height: px(h) }, g)
    })
    return g
  })

  // Rooky, on the middle square of the front row
  const z = rowZ(ROOKY.row) + S / 2
  const h = (ROOKY.size * K * S) / z
  const w = (h * 103) / 144
  const [x, y] = proj(0, z)
  const host = el('g', { class: 'gg-rooky', 'data-face': 'idle' }, svg)
  el('ellipse', { class: 'gg-shadow', cx: px(x), cy: px(y - 2), rx: px(w * 0.62), ry: px(h * 0.07) }, host)
  const rooky = el('svg', { class: 'mascot', x: px(x - w / 2), y: px(y - h * 0.97), width: px(w), height: px(h), viewBox: '0 0 103 144' }, host)
  el('use', { href: '#rook-body' }, rooky)
  el('use', { class: 'face', href: '#face-idle' }, rooky)
  return { litEls, layerEls, host, rooky }
}

export function startEndgame({ footer, scene, spacer, reduceMotion, mascot }) {
  const svg = scene.querySelector('.gg-board')
  const line = scene.querySelector('.gg-line')
  const glow = scene.querySelector('.gg-glow')
  const parts = draw(svg)
  const face = mascot(parts.rooky)

  if (reduceMotion) {
    // everything in place, no pinning and no scroll effects
    scene.classList.add('still')
    parts.litEls.forEach((e) => e.setAttribute('opacity', '0.45'))
    face.set('happy')
    return face
  }

  let frame = 0
  let shift = 0
  let cheered = false
  const update = () => {
    frame = 0
    const vh = window.innerHeight
    const box = footer.getBoundingClientRect()
    const bottom = box.bottom - shift // where the footer would be without our shift
    scene.toggleAttribute('data-pinned', box.top - shift < vh)
    const p = clamp((vh - bottom) / (scene.offsetHeight + spacer.offsetHeight))
    // hold the footer back so the scene opens up over the whole scroll, not just its own height
    shift = Math.max(0, Math.round(vh - scene.offsetHeight * p - bottom))
    footer.style.transform = shift ? `translateY(${shift}px)` : ''

    LAYERS.forEach(({ appear }, i) => {
      const t = clamp((p - appear) / 0.3)
      const g = parts.layerEls[i]
      g.style.opacity = String(t)
      g.style.transform = `translateY(${(1 - t) * 40}px)`
    })
    const lit = clamp((p - 0.08) / 0.6) * LIT_GROUPS
    parts.litEls.forEach((e, g) => e.setAttribute('opacity', String(clamp(lit - g) * 0.45)))
    const r = clamp((p - ROOKY.appear) / 0.28)
    parts.host.style.opacity = String(r)
    parts.host.style.transform = `translateY(${(1 - r) * 70}px)`
    const l = clamp((p - 0.15) / 0.35)
    line.style.opacity = String(l)
    line.style.transform = `translateY(${(1 - l) * 16}px)`
    glow.style.opacity = String(p)

    // Rooky cheers once he's all the way up, and goes back to idle if you scroll away
    if (p > 0.92 && !cheered) {
      cheered = true
      face.set('happy')
      face.hop(8)
    } else if (p < 0.8 && cheered) {
      cheered = false
      face.set('idle')
    }
  }
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(update)
  }
  update()
  addEventListener('scroll', queue, { passive: true })
  addEventListener('resize', queue)
  return face
}
