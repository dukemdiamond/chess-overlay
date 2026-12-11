/* The end of the page: the word "Rooky" across the whole width. As you scroll past the
   footer, it slides up off the scene, the letters rise one by one, a warm light comes up
   behind them, and Rooky pops up out of the second "o" and cheers.

   Same mechanics as a "reveal" footer: the scene is pinned to the bottom of the screen
   under the footer, and a spacer after it gives the scroll room to play the animation. */

const clamp = (v) => Math.min(1, Math.max(0, v))
const ease = (t) => 1 - (1 - t) ** 3

/** When each letter starts to rise, as a share of the scroll, and how long it takes. */
const LETTER_AT = 0.1
const LETTER_STEP = 0.08
const LETTER_LEN = 0.3
const ROOKY_AT = 0.62
const ROOKY_LEN = 0.26
const BITS = 14

/** Sizes the word to fill the width and seats Rooky on top of the second "o". */
function layout(scene) {
  const word = scene.querySelector('.gg-word')
  const letters = scene.querySelector('.gg-letters')
  const perch = scene.querySelector('.gg-perch')
  const o = letters.children[2]
  // fill the width: measure at 100px, then scale
  letters.style.fontSize = '100px'
  const at100 = letters.scrollWidth
  const size = Math.min((word.clientWidth * 0.96 * 100) / at100, scene.clientHeight * 0.62)
  letters.style.fontSize = `${size}px`
  // sit the baseline just above the bottom edge, so only the tail of the y runs off
  letters.style.marginBottom = '0px'
  const gap = letters.getBoundingClientRect().bottom - scene.querySelector('.gg-base').getBoundingClientRect().top
  letters.style.marginBottom = `${Math.round(size * 0.035 - gap)}px`

  // the top of the "o" glyph, from the font's own measurements
  const style = getComputedStyle(letters)
  const ctx = document.createElement('canvas').getContext('2d')
  ctx.font = `${style.fontWeight} ${size}px ${style.fontFamily}`
  const m = ctx.measureText('o')
  const baseline = scene.querySelector('.gg-base').getBoundingClientRect().top
  const box = word.getBoundingClientRect()
  const oBox = o.getBoundingClientRect()
  perch.style.left = `${oBox.left - box.left + oBox.width / 2}px`
  perch.style.top = `${baseline - m.actualBoundingBoxAscent - box.top}px`
  // on a phone the word is short, so Rooky stands taller next to it
  perch.style.setProperty('--h', `${Math.round(size * (size < 220 ? 0.62 : 0.46))}px`)
  perch.style.setProperty('--fly', String(Math.max(0.6, Math.min(1, size / 400))))
}

/** Little gold and cream squares that fly out of the "o" when Rooky lands. */
function burst(perch) {
  const host = perch.querySelector('.gg-bits')
  host.replaceChildren()
  for (let i = 0; i < BITS; i++) {
    const b = document.createElement('i')
    const a = (-160 + (140 * i) / (BITS - 1) + (Math.random() - 0.5) * 14) * (Math.PI / 180)
    const d = (90 + Math.random() * 110) * Number(getComputedStyle(perch).getPropertyValue('--fly') || 1)
    if (i % 3 === 0) b.className = 'cream'
    host.append(b)
    const spin = () => (Math.random() - 0.5) * 720
    b.animate(
      [
        { transform: 'translate(0, 0) rotate(0) scale(0.4)', opacity: 1 },
        { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d}px) rotate(${spin()}deg) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${Math.cos(a) * d * 1.25}px, ${Math.sin(a) * d + 70}px) rotate(${spin()}deg) scale(0.8)`, opacity: 0 }
      ],
      { duration: 1100 + Math.random() * 400, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' }
    )
  }
}

export function startEndgame({ footer, scene, spacer, reduceMotion, mascot }) {
  const line = scene.querySelector('.gg-line')
  const sun = scene.querySelector('.gg-sun')
  const letters = [...scene.querySelectorAll('.gg-letters > span:not(.gg-base)')]
  const perch = scene.querySelector('.gg-perch')
  const rooky = perch.querySelector('.gg-rooky')
  const face = mascot(rooky.querySelector('svg'))

  const relayout = () => layout(scene)
  relayout()
  document.fonts?.ready.then(relayout)

  if (reduceMotion) {
    // everything in place, no pinning and no scroll effects
    scene.classList.add('still')
    face.set('happy')
    addEventListener('resize', relayout)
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

    letters.forEach((el, i) => {
      const t = ease(clamp((p - LETTER_AT - i * LETTER_STEP) / LETTER_LEN))
      el.style.transform = `translateY(${(1 - t) * 105}%)`
    })
    const s = clamp(p / 0.75)
    sun.style.opacity = String(s)
    sun.style.transform = `translateX(-50%) scale(${0.55 + 0.45 * ease(s)})`
    const l = ease(clamp((p - 0.12) / 0.3))
    line.style.opacity = String(l)
    line.style.transform = `translateY(${(1 - l) * 18}px)`
    // up out of the "o": below its top he is clipped away
    const r = clamp((p - ROOKY_AT) / ROOKY_LEN)
    rooky.style.transform = `translate(-50%, ${(1 - ease(r)) * 104}%)`

    // Rooky cheers once he's all the way up, and goes back to idle if you scroll away
    if (p > 0.93 && !cheered) {
      cheered = true
      face.set('happy')
      face.hop(14)
      burst(perch)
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
  addEventListener('resize', () => {
    relayout()
    queue()
  })
  return face
}
