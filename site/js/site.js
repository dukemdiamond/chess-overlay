import { GAME } from './game.js'
import { startSand } from './sand.js'

const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/* ---- theme ---- */
const themeKey = document.documentElement.dataset.themeKey || 'rooky-theme'
function setTheme(t) {
  document.documentElement.dataset.theme = t
  localStorage.setItem(themeKey, t)
  for (const b of $$('[data-set-theme]')) b.setAttribute('aria-checked', String(b.dataset.setTheme === t))
}
for (const b of $$('[data-set-theme]')) b.addEventListener('click', () => setTheme(b.dataset.setTheme))
setTheme(document.documentElement.dataset.theme || 'system')

/* ---- chess helpers ---- */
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
const LABEL = Object.fromEntries(GRADES.map(([k, s, l]) => [k, { s, l }]))
const COLOR = {
  brilliant: '#1baca6', great: '#5c8bb0', best: '#81b64c', excellent: '#81b64c', good: '#95b776',
  book: '#a88865', inaccuracy: '#f7c631', mistake: '#e58f2a', miss: '#ee6b55', blunder: '#ca3431'
}
const BAD = new Set(['inaccuracy', 'mistake', 'miss', 'blunder'])
const SHOW_BETTER = new Set(['good', 'excellent', 'inaccuracy', 'mistake', 'miss', 'blunder'])
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w'
const moves = GAME.moves
const badge = (grade) => `<i class="g g-${grade}">${LABEL[grade].s}</i>`
const moveName = (i) => `${Math.floor(i / 2) + 1}${moves[i].color === 'w' ? '.' : '...'}${moves[i].san}`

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

const sqIndex = (name) => (8 - +name[1]) * 8 + 'abcdefgh'.indexOf(name[0])

/** Builds 64 squares inside `el`. Returns a function that paints a position on them. */
function makeBoard(el, { coords = true } = {}) {
  const squares = []
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = document.createElement('div')
      sq.className = `sq${(r + f) % 2 ? ' dark' : ''}`
      if (coords && r === 7) sq.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[f]}</span>`)
      if (coords && f === 0) sq.insertAdjacentHTML('beforeend', `<span class="coord rank">${8 - r}</span>`)
      el.append(sq)
      squares.push(sq)
    }
  }
  return (fen, uci, grade) => {
    const grid = placement(fen)
    for (let i = 0; i < 64; i++) {
      const sq = squares[i]
      const p = grid[Math.floor(i / 8)][i % 8]
      sq.classList.remove('hi')
      for (const x of sq.querySelectorAll('img, .g')) x.remove()
      if (p) {
        const img = document.createElement('img')
        img.src = `assets/pieces/${p === p.toUpperCase() ? 'l' : 'd'}${p.toLowerCase()}.svg`
        img.alt = ''
        img.draggable = false
        sq.prepend(img)
      }
    }
    if (!uci) return
    squares[sqIndex(uci.slice(0, 2))].classList.add('hi')
    const to = squares[sqIndex(uci.slice(2, 4))]
    to.classList.add('hi')
    if (grade) to.insertAdjacentHTML('beforeend', badge(grade))
  }
}

/** Runs `step` again and again while `el` is on screen. */
function whileVisible(el, step) {
  let on = false
  let running = false
  new IntersectionObserver(([e]) => {
    on = e.isIntersecting
    if (on && !running) loop()
  }).observe(el)
  async function loop() {
    running = true
    while (on) await step()
    running = false
  }
}

/* ---- review widget: the hero mock and the "try it" card ---- */
function mountReview(root, { keys = false } = {}) {
  const paint = makeBoard($('.board', root))
  const range = $('.scrub input', root)
  const graph = $('.graph', root)
  let ply = range ? +range.value : 0
  let side = 'all'

  // graph: White's winning chances, one point per position
  const pts = [winWhite(GAME.start), ...moves.map((m) => winWhite(m.eval))]
  const W = 600
  const H = 90
  const step = W / (pts.length - 1)
  const y = (w) => H - (w / 100) * H
  let cursor = null
  if (graph) {
    const line = pts.map((w, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${y(w).toFixed(1)}`).join(' ')
    const dots = moves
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
      ${dots}`
    cursor = $('.cursor', graph)
  }

  const set = (sel, fn) => $$(sel, root).forEach(fn)

  function draw() {
    const m = moves[ply]
    paint(m.fen, m.uci, m.grade)
    set('.evalbar-fill', (el) => (el.style.height = `${winWhite(m.eval)}%`))
    set('.evalbar-num', (el) => (el.textContent = fmt(m.eval)))
    set('.ri-side', (el) => {
      el.textContent = m.color === 'w' ? 'White' : 'Black'
      el.className = `ri-side ${m.color}`
    })
    set('.ri-san', (el) => (el.textContent = moveName(ply)))
    const before = ply ? moves[ply - 1].eval : GAME.start
    set('.ri-eval', (el) => (el.textContent = `${fmt(before)} → ${fmt(m.eval)}`))
    set('.ri-grade', (el) => (el.innerHTML = `${badge(m.grade)}<span style="color:${COLOR[m.grade]}">${LABEL[m.grade].l}</span>`))
    set('.mb-g', (el) => (el.innerHTML = badge(m.grade)))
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
  return { go, get ply() { return ply } }
}

const reviewCard = $('.review-card')
if (reviewCard) mountReview(reviewCard, { keys: true })

/* ---- hero film: the end of the game with Rooky running, then a question about the blunder ---- */
const film = $('.film')
if (film) {
  const paint = makeBoard($('.fboard', film))
  const FROM = 56 // 29.Rxe1
  const BLUNDER = moves.findIndex((m) => m.grade === 'blunder')
  const Q = `Why was ${moves[BLUNDER].san} a blunder?`
  const A =
    'It let the rook check on e8. After 35.Re8+ Kh7 36.Qa8, White threatens Rh8 mate, and Black has no good defence. 34...Qd1 was the only move that kept the game level.'
  const one = (sel) => $(sel, film)
  const bar = one('.o-bar')
  const chat = one('.op-chat')

  // the menu bar shows your own clock
  const tick = () => {
    const d = new Date()
    const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '')
    one('.clock').textContent = `${day} ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
  }
  tick()
  setInterval(tick, 15000)

  const clockAt = (color, i) => {
    for (let k = i; k >= 0; k--) if (moves[k].color === color) return moves[k].clk
    return 180
  }
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
  let timer = null
  function clocks(i, ms) {
    clearInterval(timer)
    const toMove = moves[i].color === 'w' ? 'b' : 'w'
    for (const c of ['w', 'b']) {
      const el = one(`.pclock[data-c="${c}"]`)
      el.textContent = mmss(clockAt(c, i))
      el.classList.toggle('run', c === toMove && i < moves.length - 1)
    }
    // run the clock of the side to move down to the time it really had at its next move
    const next = moves[i + 1]
    if (!next || !ms) return
    const from = clockAt(toMove, i)
    const to = next.clk
    const start = performance.now()
    const el = one(`.pclock[data-c="${toMove}"]`)
    timer = setInterval(() => {
      const k = Math.min(1, (performance.now() - start) / ms)
      el.textContent = mmss(from + (to - from) * k)
    }, 100)
  }

  const numbered = (from, sans) =>
    sans
      .map((san, k) => {
        const ply = from + k
        const n = Math.floor(ply / 2) + 1
        return ply % 2 === 0 ? `${n}.${san}` : k === 0 ? `${n}...${san}` : san
      })
      .join(' ')

  function panel(i) {
    const m = moves[i]
    const before = i ? moves[i - 1].eval : GAME.start
    const you = m.color === 'w'
    for (const el of $$('.side', film)) {
      el.textContent = you ? 'You' : 'Opponent'
      el.className = `side${you ? '' : ' opp'}`
    }
    one('.ob-san').textContent = m.san
    one('.ob-g').innerHTML = badge(m.grade)
    one('.op-san').textContent = moveName(i)
    one('.op-eval').textContent = `${fmt(before)} → ${fmt(m.eval)}`
    one('.op-grade').innerHTML = `${badge(m.grade)}<span style="color:${COLOR[m.grade]}">${LABEL[m.grade].l}</span>`
    one('.op-better').innerHTML = SHOW_BETTER.has(m.grade) && m.best && m.best !== m.san ? `Better: <b>${m.best}</b>` : ''
    one('.op-line').textContent = BAD.has(m.grade) && m.line.length ? numbered(i + 1, m.line.slice(0, 6)) : ''
    one('.op-text').textContent = m.text
  }

  function show(i, ms = 0) {
    const m = moves[i]
    paint(m.fen, m.uci, m.grade)
    one('.f-eval-fill').style.height = `${winWhite(m.eval)}%`
    one('.f-eval-num').textContent = fmt(m.eval).replace('+', '')
    panel(i)
    clocks(i, ms)
    // the site's move list: the last few move pairs
    const rows = []
    for (let k = 0; k <= i; k += 2) {
      const cls = (j) => (j === i ? ' class="now"' : '')
      rows.push(`<li><span>${k / 2 + 1}.</span><span${cls(k)}>${moves[k].san}</span><span${cls(k + 1)}>${k + 1 <= i ? moves[k + 1].san : ''}</span></li>`)
    }
    one('.f-moves').innerHTML = rows.slice(-20).join('')
  }

  function reset() {
    one('.f-end').classList.remove('on')
    chat.className = 'op-chat'
    one('.op-move').classList.remove('fade')
    one('.ob-q').textContent = ''
    one('.op-you').textContent = ''
    one('.op-a').textContent = ''
  }

  async function ask() {
    bar.classList.add('typing')
    for (const ch of Q) {
      one('.ob-q').textContent += ch
      await wait(42)
    }
    await wait(450)
    one('.ob-enter').classList.add('hit')
    await wait(220)
    one('.ob-enter').classList.remove('hit')
    bar.classList.remove('typing')
    one('.ob-q').textContent = ''
    panel(BLUNDER)
    one('.op-you').textContent = Q
    chat.className = 'op-chat on thinking'
    await wait(1400)
    chat.className = 'op-chat on'
    const words = A.split(' ')
    for (let k = 0; k < words.length; k++) {
      one('.op-a').textContent = words.slice(0, k + 1).join(' ')
      await wait(55)
    }
  }

  if (reduceMotion) {
    show(moves.length - 1)
    one('.f-end').classList.add('on')
    panel(BLUNDER)
    one('.op-you').textContent = Q
    one('.op-a').textContent = A
    chat.className = 'op-chat on'
  } else {
    show(FROM - 1)
    whileVisible(film, async () => {
      reset()
      show(FROM - 1)
      await wait(900)
      for (let i = FROM; i < moves.length; i++) {
        const hold = i === BLUNDER ? 3400 : 1500
        show(i, hold)
        await wait(hold)
      }
      clearInterval(timer)
      one('.f-end').classList.add('on')
      await wait(1500)
      await ask()
      await wait(6500)
    })
  }
}

/* ---- how it helps ---- */

// 1. watches: the first moves appear on a small board and in the status line
const watch = $('.art-watch')
if (watch) {
  const paint = makeBoard($('.mini-board', watch), { coords: false })
  const line = $('.watch-moves', watch)
  const N = 8
  const show = (n) => {
    paint(n ? moves[n - 1].fen : START, n ? moves[n - 1].uci : null)
    line.textContent = n ? moves.slice(0, n).map((m, i) => (i % 2 ? m.san : `${i / 2 + 1}.${m.san}`)).join(' ') : 'New game found'
  }
  show(reduceMotion ? N : 0)
  if (!reduceMotion) {
    whileVisible(watch, async () => {
      for (let n = 0; n <= N; n++) {
        show(n)
        await wait(n ? 900 : 1400)
      }
      await wait(1600)
    })
  }
}

// 2. grades: real grades from the game, one after another
const ticket = $('.ticket')
if (ticket) {
  // 34...Kg8, 22.b4, 23...Nxc4, 13...Be7, 21.O-O
  const picks = [67, 42, 45, 25, 40].filter((i) => moves[i])
  const show = (i) => {
    const m = moves[i]
    const before = i ? moves[i - 1].eval : GAME.start
    ticket.classList.remove('pop')
    void ticket.offsetWidth
    ticket.classList.add('pop')
    $('.t-g', ticket).innerHTML = badge(m.grade)
    $('.t-san', ticket).textContent = moveName(i)
    $('.t-label', ticket).textContent = LABEL[m.grade].l
    $('.t-label', ticket).style.color = COLOR[m.grade]
    $('.t-eval', ticket).textContent = `${fmt(before)} → ${fmt(m.eval)}`
    $('.t-text', ticket).textContent = m.text + (SHOW_BETTER.has(m.grade) && m.best !== m.san ? ` Better was ${m.best}.` : '')
    const bar = $('.t-bar i', ticket)
    bar.style.transition = 'none'
    bar.style.width = `${winWhite(before)}%`
    void bar.offsetWidth
    bar.style.transition = ''
    requestAnimationFrame(() => (bar.style.width = `${winWhite(m.eval)}%`))
  }
  show(picks[0])
  if (!reduceMotion) {
    let k = 0
    whileVisible(ticket, async () => {
      await wait(2800)
      k = (k + 1) % picks.length
      show(picks[k])
    })
  }
}

// 3. ask: a question types itself, then the answer appears
const ask = $('.art-ask')
if (ask) {
  const Q = 'Why is b4 a mistake?'
  const A =
    "It doesn't stop Black's threat. After 22...Bxf3 23.Nxf3 the d2 knight no longer guards c4, so 23...Nxc4 wins a pawn, and the queen can't take back because the rook on c8 covers c4. 22.Ne5 moves the knight the bishop wanted to take."
  const q = $('.ask-q', ask)
  const a = $('.ask-a', ask)
  if (reduceMotion) {
    q.textContent = Q
    a.textContent = A
    a.classList.add('on')
  } else {
    whileVisible(ask, async () => {
      q.textContent = ''
      a.textContent = ''
      a.classList.remove('on')
      await wait(700)
      for (const ch of Q) {
        q.textContent += ch
        await wait(45)
      }
      await wait(500)
      a.classList.add('on')
      const words = A.split(' ')
      for (let i = 0; i < words.length; i++) {
        a.textContent = words.slice(0, i + 1).join(' ')
        await wait(55)
      }
      await wait(4200)
    })
  }
}

/* ---- practice ---- */

// retry: the position before 34...Kg8, then the better move
const retry = $('.art-retry')
if (retry) {
  const i = moves.findIndex((m) => m.grade === 'blunder')
  const paint = makeBoard($('.retry-board', retry), { coords: false })
  const text = $('.retry-text', retry)
  const msg = $('.retry-msg', retry)
  const best = moves[i].best
  // 34...Qd1: the queen goes from a1 to d1
  const grid = placement(moves[i - 1].fen)
  grid[7][0] = null
  grid[7][3] = 'q'
  const after = grid.map((r) => r.map((p) => p || '1').join('').replace(/1+/g, (m) => String(m.length))).join('/')
  const states = [
    () => {
      paint(moves[i - 1].fen, moves[i - 1].uci)
      text.textContent = `Find a better move than ${moves[i].san}.`
      msg.className = 'retry-msg'
    },
    () => {
      text.textContent = `Checking ${best}`
    },
    () => {
      paint(after, 'a1d1', 'best')
      text.textContent = `${best} is the best move.`
      msg.className = 'retry-msg right'
    }
  ]
  if (reduceMotion) states.forEach((s) => s())
  else {
    whileVisible(retry, async () => {
      states[0]()
      await wait(2400)
      states[1]()
      await wait(900)
      states[2]()
      await wait(3000)
    })
  }
}

// counts: the grade table from the Analyzer, with one row lit at a time
const counts = $('.counts')
if (counts) {
  const order = ['great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'blunder']
  const tally = (c, g) => moves.filter((m) => m.color === c && m.grade === g).length
  counts.innerHTML =
    `<div class="c-acc"><span><b>${GAME.acc.w.toFixed(1)}</b>White</span><span><b>${GAME.acc.b.toFixed(1)}</b>Black</span></div>` +
    order
      .map((g) => {
        const w = tally('w', g)
        const b = tally('b', g)
        return `<div class="c-row" data-g="${g}"><span class="c-n${w ? '' : ' zero'}">${w}</span><span class="c-g">${badge(g)}${LABEL[g].l}</span><span class="c-n${b ? '' : ' zero'}">${b}</span></div>`
      })
      .join('')
  const lit = ['blunder', 'mistake', 'great']
  if (!reduceMotion) {
    let k = 0
    whileVisible(counts, async () => {
      for (const r of $$('.c-row', counts)) r.classList.toggle('lit', r.dataset.g === lit[k])
      k = (k + 1) % lit.length
      await wait(1800)
    })
  }
}

// modes: All and Learn, switching back and forth
const modes = $('.modes-card')
if (modes) {
  const show = (m) => {
    for (const t of $$('.mc-tabs span', modes)) t.classList.toggle('on', t.dataset.m === m)
    $('.sw[data-k="eval"]', modes).classList.toggle('on', m === 'all')
    $('.mc-val', modes).textContent = m === 'all' ? 'Both sides' : 'Your moves'
    $('.mc-cap', modes).textContent = m === 'all' ? 'Off' : '1600'
  }
  show('learn')
  if (!reduceMotion) {
    let m = 'learn'
    whileVisible(modes, async () => {
      await wait(2200)
      m = m === 'all' ? 'learn' : 'all'
      show(m)
    })
  }
}

// fits: the board changes colours as the site tab changes
const sites = $('.art-sites')
if (sites && !reduceMotion) {
  let k = 0
  whileVisible(sites, async () => {
    await wait(1800)
    k = (k + 1) % 3
    sites.dataset.s = String(k)
    $$('.site-tab', sites).forEach((t, i) => t.classList.toggle('on', i === k))
  })
}

// fits: Incognito takes Rooky out of the Dock
const dock = $('.art-dock')
if (dock && !reduceMotion) {
  whileVisible(dock, async () => {
    await wait(2200)
    dock.classList.toggle('inc')
  })
}

/* ---- cards rise in as they scroll into view ---- */
if (!reduceMotion && 'IntersectionObserver' in window) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue
        const el = e.target
        // cards in one row come in one after another
        setTimeout(() => el.classList.remove('pre'), 90 * [...el.parentNode.children].indexOf(el))
        io.unobserve(el)
      }
    },
    { rootMargin: '0px 0px -10% 0px' }
  )
  for (const el of $$('.reveal')) {
    el.classList.add('pre', 'shown')
    io.observe(el)
  }
}

// the sand under the page moves with the pointer
const sandHost = document.querySelector('.sand')
if (sandHost) startSand(sandHost)
