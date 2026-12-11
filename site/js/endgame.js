/* The end of the page: the word "Rooky" across the whole width, drawn in thin gold lines.
   As you scroll past the footer, it slides up off the scene, the letters rise one by one,
   and a warm light comes up behind them.

   Same mechanics as a "reveal" footer: the scene is pinned to the bottom of the screen
   under the footer, and a spacer after it gives the scroll room to play the animation. */

const clamp = (v) => Math.min(1, Math.max(0, v))
const ease = (t) => 1 - (1 - t) ** 3

/** When each letter starts to rise, as a share of the scroll, and how long it takes. */
const LETTER_AT = 0.1
const LETTER_STEP = 0.1
const LETTER_LEN = 0.4

/** Sizes the word to fill the width and runs one gradient across all its letters. */
function layout(scene) {
  const word = scene.querySelector('.gg-word')
  const letters = scene.querySelector('.gg-letters')
  // fill the width: measure at 100px, then scale
  letters.style.fontSize = '100px'
  const at100 = letters.scrollWidth
  const size = Math.min((word.clientWidth * 0.96 * 100) / at100, scene.clientHeight * 0.7)
  letters.style.fontSize = `${size}px`
  // sit the baseline just above the bottom edge, so only the tail of the y runs off
  letters.style.marginBottom = '0px'
  const gap = letters.getBoundingClientRect().bottom - scene.querySelector('.gg-base').getBoundingClientRect().top
  letters.style.marginBottom = `${Math.round(size * 0.035 - gap)}px`
  // each letter paints its own slice of a gradient as wide as the word
  letters.style.setProperty('--gw', `${letters.clientWidth}px`)
  for (const el of letters.children) el.style.setProperty('--gx', `${-el.offsetLeft}px`)
}

export function startEndgame({ footer, scene, spacer, reduceMotion }) {
  const sun = scene.querySelector('.gg-sun')
  const letters = [...scene.querySelectorAll('.gg-letters > span:not(.gg-base)')]

  const relayout = () => layout(scene)
  relayout()
  document.fonts?.ready.then(relayout)

  if (reduceMotion) {
    // everything in place, no pinning and no scroll effects
    scene.classList.add('still')
    addEventListener('resize', relayout)
    return
  }

  let frame = 0
  let shift = 0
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
}
