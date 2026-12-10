import { OPERA } from './opera.js'

const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---- theme ---- */
const themeKey = document.documentElement.dataset.themeKey || 'rooky-theme'
function setTheme(t) {
  document.documentElement.dataset.theme = t
  localStorage.setItem(themeKey, t)
  for (const b of $$('[data-set-theme]')) b.setAttribute('aria-checked', String(b.dataset.setTheme === t))
}
for (const b of $$('[data-set-theme]')) b.addEventListener('click', () => setTheme(b.dataset.setTheme))
setTheme(document.documentElement.dataset.theme || 'system')

/* ---- moving rows: grades, openings, tactics ---- */
const GRADES = [
  ['brilliant', '!!', 'Brilliant'],
  ['great', '!', 'Great'],
  ['best', '★', 'Best'],
  ['excellent', '✓', 'Excellent'],
  ['good', '✓', 'Good'],
  ['book', '≡', 'Book'],
  ['inaccuracy', '?!', 'Inaccuracy'],
  ['mistake', '?', 'Mistake'],
  ['miss', '×', 'Miss'],
  ['blunder', '??', 'Blunder']
]
const OPENINGS = [
  'Sicilian Defense', "Queen's Gambit Declined", 'Caro-Kann Defense', 'French Defense', 'Ruy Lopez', 'Italian Game',
  "King's Indian Defense", 'London System', 'Scandinavian Defense', 'English Opening', 'Nimzo-Indian Defense',
  'Pirc Defense', 'Dutch Defense', 'Grünfeld Defense', 'Vienna Game', 'Philidor Defense', 'Slav Defense', 'Scotch Game'
]
const TACTICS = ['fork', 'pin', 'skewer', 'discovered attack', 'hanging piece', 'mate in 2', 'mate in 3', 'wins the queen', 'loses a pawn']

const rows = $('[data-rows]')
if (rows) {
  const row = (items, dur, dir) => {
    const r = document.createElement('div')
    r.className = 'm-row'
    r.style.setProperty('--dur', `${dur}s`)
    r.style.setProperty('--dir', dir)
    // twice, so the loop is seamless
    r.innerHTML = items.concat(items).join('')
    return r
  }
  const grades = GRADES.map(([k, s, l]) => `<span class="m-item"><i class="g g-${k}">${s}</i>${l}</span>`)
  rows.append(
    row(grades.concat(grades), 50, 'normal'),
    row(OPENINGS.map((o) => `<span class="m-item opening">${o}</span>`), 80, 'reverse'),
    row(TACTICS.concat(TACTICS).map((t) => `<span class="m-item tactic">${t}</span>`), 60, 'normal')
  )
  const toggle = $('.marquee-toggle')
  const pause = (on) => {
    rows.classList.toggle('paused', on)
    toggle.setAttribute('aria-pressed', String(on))
  }
  toggle.addEventListener('click', () => pause(!rows.classList.contains('paused')))
  if (reduceMotion) pause(true)
}

/* ---- what's inside ---- */
const items = $$('.inside-item')
const dots = $$('.inside-dots i')
if (items.length && !reduceMotion) {
  let i = 0
  setInterval(() => {
    items[i].classList.remove('on')
    dots[i].classList.remove('on')
    i = (i + 1) % items.length
    items[i].classList.add('on')
    dots[i].classList.add('on')
  }, 2600)
}

/* ---- interactive review ---- */
const LABEL = Object.fromEntries(GRADES.map(([k, s, l]) => [k, { s, l }]))
const COLOR = {
  brilliant: '#1baca6', great: '#5c8bb0', best: '#81b64c', excellent: '#81b64c', good: '#95b776',
  book: '#a88865', inaccuracy: '#f7c631', mistake: '#e58f2a', miss: '#ee6b55', blunder: '#ca3431'
}
const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder'])
const SHOW_BETTER = new Set(['good', 'excellent', 'inaccuracy', 'mistake', 'miss', 'blunder'])

function winWhite(score) {
  if ('mate' in score) return score.mate > 0 ? 100 : score.mate < 0 ? 0 : 50
  const cp = Math.max(-1000, Math.min(1000, score.cp))
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1)
}

function fmt(score) {
  if ('mate' in score) return score.mate === 0 ? '#' : `M${Math.abs(score.mate)}`
  const v = score.cp / 100
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`
}

function placement(fen) {
  const out = []
  for (const row of fen.split(' ')[0].split('/')) {
    const r = []
    for (const ch of row) {
      if (/\d/.test(ch)) for (let k = 0; k < +ch; k++) r.push(null)
      else r.push(ch)
    }
    out.push(r)
  }
  return out
}

/**
 * Mounts the review widget inside `root`: a board, eval bar, move details and,
 * if present, a slider, eval graph and side picker. Returns `go(ply)`.
 */
function mountReview(root, { keys = false } = {}) {
  const board = $('.board', root)
  const moves = OPERA.moves
  const range = $('.scrub input', root)
  const graph = $('.graph', root)
  let ply = range ? +range.value : 0
  let side = 'all'

  const squares = []
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = document.createElement('div')
      sq.className = `sq${(r + f) % 2 ? ' dark' : ''}`
      if (r === 7) sq.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[f]}</span>`)
      if (f === 0) sq.insertAdjacentHTML('beforeend', `<span class="coord rank">${8 - r}</span>`)
      board.append(sq)
      squares.push(sq)
    }
  }
  const idx = (name) => (8 - +name[1]) * 8 + 'abcdefgh'.indexOf(name[0])

  // graph: White's winning chances, one point per position
  const pts = [winWhite(OPERA.start), ...moves.map((m) => winWhite(m.eval))]
  const W = 600
  const H = 90
  const step = W / (pts.length - 1)
  const y = (w) => H - (w / 100) * H
  let cursor = null
  if (graph) {
    const line = pts.map((w, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${y(w).toFixed(1)}`).join(' ')
    const dotsSvg = moves
      .map((m, i) =>
        BAD.has(m.grade) || m.grade === 'great'
          ? `<line x1="${(i + 1) * step}" x2="${(i + 1) * step}" y1="${y(pts[i + 1])}" y2="${y(pts[i + 1])}" stroke="${COLOR[m.grade]}" stroke-width="8" stroke-linecap="round" vector-effect="non-scaling-stroke" />`
          : ''
      )
      .join('')
    graph.innerHTML = `
      <path d="${line} L${W},${H} L0,${H} Z" fill="#f0f0f0" />
      <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="rgba(128,128,128,0.5)" stroke-width="1" vector-effect="non-scaling-stroke" />
      <line class="cursor" y1="0" y2="${H}" stroke="#5b8fd6" stroke-width="2" vector-effect="non-scaling-stroke" />
      ${dotsSvg}`
    cursor = $('.cursor', graph)
  }

  const set = (sel, fn) => {
    const el = $(sel, root)
    if (el) fn(el)
  }

  function draw() {
    const m = moves[ply]
    const grid = placement(m.fen)
    for (let i = 0; i < 64; i++) {
      const sq = squares[i]
      const p = grid[Math.floor(i / 8)][i % 8]
      sq.classList.remove('hi')
      for (const el of sq.querySelectorAll('img, .g')) el.remove()
      if (p) {
        const img = document.createElement('img')
        img.src = `assets/pieces/${p === p.toUpperCase() ? 'l' : 'd'}${p.toLowerCase()}.svg`
        img.alt = ''
        img.draggable = false
        sq.prepend(img)
      }
    }
    const from = idx(m.uci.slice(0, 2))
    const to = idx(m.uci.slice(2, 4))
    squares[from].classList.add('hi')
    squares[to].classList.add('hi')
    squares[to].insertAdjacentHTML('beforeend', `<i class="g g-${m.grade}">${LABEL[m.grade].s}</i>`)

    set('.evalbar-fill', (el) => (el.style.height = `${winWhite(m.eval)}%`))
    set('.evalbar-num', (el) => (el.textContent = fmt(m.eval)))
    set('.ri-side', (el) => {
      el.textContent = m.color === 'w' ? 'White' : 'Black'
      el.className = `ri-side ${m.color}`
    })
    const num = Math.floor(ply / 2) + 1
    set('.ri-san', (el) => (el.textContent = `${num}${m.color === 'w' ? '.' : '...'}${m.san}`))
    const before = ply ? moves[ply - 1].eval : OPERA.start
    set('.ri-eval', (el) => (el.textContent = `${fmt(before)} → ${fmt(m.eval)}`))
    set('.ri-grade', (el) => (el.innerHTML = `<i class="g g-${m.grade}">${LABEL[m.grade].s}</i><span style="color:${COLOR[m.grade]}">${LABEL[m.grade].l}</span>`))
    set('.ri-better', (el) => (el.innerHTML = SHOW_BETTER.has(m.grade) && m.best && m.best !== m.san ? `Better: <b>${m.best}</b>` : ''))
    set('.ri-text', (el) => (el.textContent = m.text))
    set('.scrub-num', (el) => (el.textContent = `${ply + 1} / ${moves.length}`))
    set('.demo-progress i', (el) => (el.style.width = `${((ply + 1) / moves.length) * 100}%`))
    if (range) range.value = String(ply)
    if (cursor) {
      cursor.setAttribute('x1', String((ply + 1) * step))
      cursor.setAttribute('x2', String((ply + 1) * step))
    }
  }

  const allowed = (i) => side === 'all' || moves[i].color === side
  function go(i, dir = 1) {
    i = Math.max(0, Math.min(moves.length - 1, i))
    // with a side picked, step to that side's nearest move
    while (!allowed(i) && i + dir >= 0 && i + dir < moves.length) i += dir
    if (!allowed(i)) return
    ply = i
    draw()
  }

  range?.addEventListener('input', () => go(+range.value))
  graph?.addEventListener('click', (e) => {
    const r = graph.getBoundingClientRect()
    go(Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1)) - 1)
  })
  for (const b of $$('.seg button', root)) {
    b.addEventListener('click', () => {
      side = b.dataset.side
      for (const x of $$('.seg button', root)) x.setAttribute('aria-selected', String(x === b))
      go(ply)
    })
  }
  if (keys) {
    document.addEventListener('keydown', (e) => {
      const r = root.getBoundingClientRect()
      const onScreen = r.top < innerHeight * 0.7 && r.bottom > innerHeight * 0.3
      if (!onScreen || e.target.closest('input:not([type=range]), textarea')) return
      if (e.key === 'ArrowRight') {
        e.preventDefault()
        go(ply + 1, 1)
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        go(ply - 1, -1)
      }
    })
  }
  draw()
  return { go, get ply() { return ply }, count: moves.length }
}

const reviewCard = $('.review-card')
if (reviewCard) mountReview(reviewCard, { keys: true })

/* the hero demo plays the game by itself, and pauses while you point at it */
const demo = $('.demo')
if (demo) {
  const r = mountReview(demo)
  let paused = reduceMotion
  demo.addEventListener('mouseenter', () => (paused = true))
  demo.addEventListener('mouseleave', () => (paused = reduceMotion))
  setInterval(() => {
    if (paused || document.hidden) return
    r.go(r.ply + 1 >= r.count ? 0 : r.ply + 1)
  }, 1700)
  for (const b of $$('[data-step]', demo)) b.addEventListener('click', () => r.go(r.ply + +b.dataset.step, +b.dataset.step))
}
