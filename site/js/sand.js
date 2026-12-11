// Grain that moves when the pointer moves through it.
//
// A coarse fluid grid (one cell per 16 CSS px) runs on the CPU. The pointer pushes
// the fluid, the fluid carries a displacement field, and a WebGL pass draws the
// page's grain texture shifted by that displacement. Grain that gets pushed
// together draws a little denser. The displacement eases back to zero, so the
// sand settles once the pointer stops, and then the loop sleeps.
//
// Without WebGL2, with reduced motion, or on touch screens, the static CSS grain
// stays.
//
// The sim and the draw run on the main thread, so they share it with the page's
// animations. To leave room for those, the loop runs at most 60 times a second
// (ProMotion screens would otherwise run it 120 times), the pointer doesn't push
// the sand while it's over the demo or the review board (the sand is hidden under
// them anyway), and nothing runs while the page's sheet is off screen.

const CELL = 16 // CSS px per fluid cell
const RADIUS = 46 // CSS px; how wide the pointer's push is
const MAX_SPEED = 900 // CSS px/s; faster swipes push no harder
const DRAG = 0.85 // s; how long the fluid keeps moving
const SETTLE = 2.4 // s; how long the sand takes to ease back
const MAX_SHIFT = 70 // CSS px
const PRESSURE_STEPS = 16
const MIN_FRAME = 12 // ms; a 120 Hz frame is 8.3 ms, a 60 Hz one 16.7, so this keeps it near 60
const COVERED = '.mac, .review-card' // the sand under these can't be seen

const VERT = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uShift; // displacement per cell, CSS px
uniform sampler2D uNoise; // the grain tile, at device resolution
uniform vec2 uView;       // canvas size, device px
uniform vec2 uCells;      // grid size, cells
uniform float uDpr, uCell, uTile;
out vec4 color;
vec2 shiftAt(vec2 css) { return texture(uShift, (css / uCell + 1.0) / uCells).xy; }
void main() {
  vec2 css = vec2(gl_FragCoord.x, uView.y - gl_FragCoord.y) / uDpr;
  vec2 d = shiftAt(css);
  float h = uCell * 0.5;
  float spread = (shiftAt(css + vec2(h, 0.0)).x - shiftAt(css - vec2(h, 0.0)).x
                + shiftAt(css + vec2(0.0, h)).y - shiftAt(css - vec2(0.0, h)).y) / (2.0 * h);
  vec4 grain = texture(uNoise, (css - d) * uDpr / uTile);
  // pushed together reads denser, pulled apart reads thinner
  color = grain * clamp(1.0 - 2.4 * spread, 0.35, 2.2);
}`

function noiseUrl() {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--noise').trim()
  const m = raw.match(/^url\((['"]?)(.*)\1\)$/s)
  return m ? m[2] : null
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

export function startSand(host) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return

  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' })
  if (!gl) return

  const prog = program(gl, VERT, FRAG)
  if (!prog) return
  const loc = (n) => gl.getUniformLocation(prog, n)
  const u = { shift: loc('uShift'), noise: loc('uNoise'), view: loc('uView'), cells: loc('uCells'), dpr: loc('uDpr'), cell: loc('uCell'), tile: loc('uTile') }
  gl.bindVertexArray(gl.createVertexArray())

  const shiftTex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, shiftTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  const noiseTex = gl.createTexture()
  let tilePx = 0

  // ---- fluid state ----
  let W = 0, H = 0, N = 0 // grid size, with a one-cell border
  let vx, vy, tx, ty, p, div, dx, dy, ex, ey, upload
  let dpr = 1

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2)
    const w = innerWidth, h = innerHeight
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    W = Math.ceil(w / CELL) + 2
    H = Math.ceil(h / CELL) + 2
    N = W * H
    ;[vx, vy, tx, ty, p, div, dx, dy, ex, ey] = Array.from({ length: 10 }, () => new Float32Array(N))
    upload = new Float32Array(N * 2)
    wake()
  }

  let loads = 0
  /** True if the tile came out empty: Safari can draw an SVG before it has rendered its filter. */
  function blank(ctx, size) {
    const d = ctx.getImageData(0, 0, Math.min(size, 32), Math.min(size, 32)).data
    for (let i = 3; i < d.length; i += 4) if (d[i]) return false
    return true
  }

  async function loadNoise() {
    const url = noiseUrl()
    if (!url) return false
    // a theme switch while an older tile is loading: only the newest load may upload its tile
    const mine = ++loads
    const img = await loadImage(url)
    await img.decode?.().catch(() => undefined)
    const size = Math.round((img.naturalWidth || 220) * dpr)
    const c = document.createElement('canvas')
    c.width = c.height = size
    const ctx = c.getContext('2d', { willReadFrequently: true })
    for (let attempt = 0; attempt < 5; attempt++) {
      ctx.clearRect(0, 0, size, size)
      ctx.drawImage(img, 0, 0, size, size)
      if (!blank(ctx, size)) break
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)))
    }
    if (mine !== loads) return false
    gl.bindTexture(gl.TEXTURE_2D, noiseTex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c) // throws if the image tainted the canvas
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    tilePx = size
    return true
  }

  // ---- pointer ----
  let last = null // { x, y, t }
  let push = null // { ax, ay, bx, by, vx, vy } since the last step
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return
      if (e.target instanceof Element && e.target.closest(COVERED)) {
        last = null
        return
      }
      const t = performance.now()
      if (last && t > last.t) {
        const ms = Math.max(8, t - last.t)
        let sx = ((e.clientX - last.x) / ms) * 1000
        let sy = ((e.clientY - last.y) / ms) * 1000
        const speed = Math.hypot(sx, sy)
        if (speed > 0) {
          const k = (MAX_SPEED * Math.tanh(speed / MAX_SPEED)) / speed
          sx *= k
          sy *= k
        }
        push = { ax: push?.ax ?? last.x, ay: push?.ay ?? last.y, bx: e.clientX, by: e.clientY, vx: sx, vy: sy }
        wake()
      }
      last = { x: e.clientX, y: e.clientY, t }
    },
    { passive: true }
  )
  document.documentElement.addEventListener('pointerleave', () => (last = null))

  // pulls the fluid near the pointer's path toward the pointer's velocity
  function applyPush(dt) {
    if (!push) return
    const { ax, ay, bx, by } = push
    const abx = bx - ax, aby = by - ay
    const len2 = Math.max(abx * abx + aby * aby, 1e-4)
    const r2 = RADIUS * RADIUS
    const reach = RADIUS * 2
    const i0 = Math.max(1, Math.floor((Math.min(ax, bx) - reach) / CELL) + 1)
    const i1 = Math.min(W - 2, Math.ceil((Math.max(ax, bx) + reach) / CELL) + 1)
    const j0 = Math.max(1, Math.floor((Math.min(ay, by) - reach) / CELL) + 1)
    const j1 = Math.min(H - 2, Math.ceil((Math.max(ay, by) + reach) / CELL) + 1)
    const blend = 1 - Math.exp(-14 * dt)
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = (i - 0.5) * CELL, py = (j - 0.5) * CELL
        const t = Math.min(1, Math.max(0, ((px - ax) * abx + (py - ay) * aby) / len2))
        const qx = px - ax - t * abx, qy = py - ay - t * aby
        const w = Math.exp(-(qx * qx + qy * qy) / r2) * blend
        if (w < 0.002) continue
        const k = j * W + i
        vx[k] += (push.vx - vx[k]) * w
        vy[k] += (push.vy - vy[k]) * w
      }
    }
    push = null
  }

  // bilinear sample of a cell field at a point given in cells
  function sample(f, x, y) {
    x = Math.min(W - 1.001, Math.max(0, x))
    y = Math.min(H - 1.001, Math.max(0, y))
    const i = x | 0, j = y | 0
    const fx = x - i, fy = y - j
    const k = j * W + i
    return (f[k] * (1 - fx) + f[k + 1] * fx) * (1 - fy) + (f[k + W] * (1 - fx) + f[k + W + 1] * fx) * fy
  }

  // carries fields a and b along the flow, backward in time (semi-Lagrangian)
  function advect(a, b, outA, outB, dt) {
    const s = dt / CELL
    for (let j = 1; j < H - 1; j++) {
      for (let i = 1; i < W - 1; i++) {
        const k = j * W + i
        const x = i - s * vx[k], y = j - s * vy[k]
        outA[k] = sample(a, x, y)
        outB[k] = sample(b, x, y)
      }
    }
  }

  // makes the flow swirl around the pointer instead of piling up
  function project() {
    const h = CELL
    for (let j = 1; j < H - 1; j++) {
      for (let i = 1; i < W - 1; i++) {
        const k = j * W + i
        div[k] = (vx[k + 1] - vx[k - 1] + vy[k + W] - vy[k - W]) / (2 * h)
        p[k] = 0
      }
    }
    for (let n = 0; n < PRESSURE_STEPS; n++) {
      for (let j = 1; j < H - 1; j++) {
        for (let i = 1; i < W - 1; i++) {
          const k = j * W + i
          p[k] = (p[k - 1] + p[k + 1] + p[k - W] + p[k + W] - h * h * div[k]) / 4
        }
      }
    }
    for (let j = 1; j < H - 1; j++) {
      for (let i = 1; i < W - 1; i++) {
        const k = j * W + i
        vx[k] -= (p[k + 1] - p[k - 1]) / (2 * h)
        vy[k] -= (p[k + W] - p[k - W]) / (2 * h)
      }
    }
  }

  function step(dt) {
    applyPush(dt)
    advect(vx, vy, tx, ty, dt)
    const keep = Math.exp(-dt / DRAG)
    for (let k = 0; k < N; k++) {
      vx[k] = tx[k] * keep
      vy[k] = ty[k] * keep
    }
    project()

    advect(dx, dy, ex, ey, dt)
    const settle = Math.exp(-dt / SETTLE)
    let busy = 0
    for (let k = 0; k < N; k++) {
      let sx = (ex[k] + vx[k] * dt) * settle
      let sy = (ey[k] + vy[k] * dt) * settle
      const m = Math.hypot(sx, sy)
      if (m > MAX_SHIFT) {
        sx *= MAX_SHIFT / m
        sy *= MAX_SHIFT / m
      }
      dx[k] = sx
      dy[k] = sy
      busy = Math.max(busy, m, Math.abs(vx[k]) * 0.05, Math.abs(vy[k]) * 0.05)
    }
    return busy > 0.04
  }

  function draw() {
    for (let k = 0; k < N; k++) {
      upload[2 * k] = dx[k]
      upload[2 * k + 1] = dy[k]
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, shiftTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, W, H, 0, gl.RG, gl.FLOAT, upload)
    gl.uniform1i(u.shift, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, noiseTex)
    gl.uniform1i(u.noise, 1)
    gl.uniform2f(u.view, canvas.width, canvas.height)
    gl.uniform2f(u.cells, W, H)
    gl.uniform1f(u.dpr, dpr)
    gl.uniform1f(u.cell, CELL)
    gl.uniform1f(u.tile, tilePx)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // ---- loop: runs while the sand moves, sleeps once it settles ----
  let frame = 0
  let prev = 0
  let ready = false
  let onScreen = true
  function wake() {
    if (!frame && ready && onScreen && !document.hidden) {
      prev = 0
      frame = requestAnimationFrame(tick)
    }
  }
  function tick(t) {
    frame = 0
    if (!onScreen) return
    // on a 120 Hz screen, skip every other frame
    if (prev && t - prev < MIN_FRAME) {
      frame = requestAnimationFrame(tick)
      return
    }
    const dt = prev ? Math.min(1 / 30, (t - prev) / 1000) : 1 / 60
    prev = t
    const moving = step(dt)
    draw()
    if (moving || push) frame = requestAnimationFrame(tick)
  }
  document.addEventListener('visibilitychange', wake)
  new IntersectionObserver(([e]) => {
    onScreen = e.isIntersecting
    wake()
  }).observe(host)

  let resizeTimer = 0
  addEventListener('resize', () => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(resize, 120)
  })

  const retheme = async () => {
    try {
      if (await loadNoise()) {
        draw()
      }
    } catch {
      /* keep the last tile */
    }
  }
  new MutationObserver(retheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme)

  resize()
  loadNoise()
    .then((ok) => {
      if (!ok) return
      host.append(canvas)
      document.documentElement.classList.add('sand-live')
      ready = true
      draw()
    })
    .catch(() => {
      /* the static CSS grain stays */
    })
}

function program(gl, vs, fs) {
  const p = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs]
  ]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.error('sand shader', gl.getShaderInfoLog(s))
      return null
    }
    gl.attachShader(p, s)
  }
  gl.linkProgram(p)
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null
}
