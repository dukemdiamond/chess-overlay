/* The bottom of the footer: the word "Rooky" across the whole width, drawn in thin gold lines.
   As it scrolls into view the letters rise one by one and a warm light comes up under them. */

const clamp = (v) => Math.min(1, Math.max(0, v))
const ease = (t) => 1 - (1 - t) ** 3

/** When each letter starts to rise, as a share of the word coming into view, and how long it takes. */
const LETTER_AT = 0
const LETTER_STEP = 0.1
const LETTER_LEN = 0.55

/** Sizes the word to fill the width and runs one gradient across all its letters. */
function layout(word) {
  const letters = word.querySelector('.gg-letters')
  // fill the width: measure at 100px, then scale
  letters.style.fontSize = '100px'
  const at100 = letters.scrollWidth
  const size = (word.clientWidth * 0.94 * 100) / at100
  letters.style.fontSize = `${size}px`
  // sit the baseline just above the bottom edge, so only the tail of the y runs off
  letters.style.marginBottom = '0px'
  const gap = letters.getBoundingClientRect().bottom - word.querySelector('.gg-base').getBoundingClientRect().top
  letters.style.marginBottom = `${Math.round(size * 0.035 - gap)}px`
  // each letter paints its own slice of a gradient as wide as the word
  letters.style.setProperty('--gw', `${letters.clientWidth}px`)
  for (const el of letters.children) el.style.setProperty('--gx', `${-el.offsetLeft}px`)
}

export function startEndgame({ word, reduceMotion }) {
  const sun = word.querySelector('.gg-sun')
  const letters = [...word.querySelectorAll('.gg-letters > span:not(.gg-base)')]

  const relayout = () => layout(word)
  relayout()
  document.fonts?.ready.then(relayout)
  if (reduceMotion) {
    addEventListener('resize', relayout)
    return
  }

  let frame = 0
  const update = () => {
    frame = 0
    // 0 when the word's top reaches the bottom of the screen, 1 when the page is scrolled to the end
    const box = word.getBoundingClientRect()
    const p = clamp((innerHeight - box.top) / box.height)
    letters.forEach((el, i) => {
      const t = ease(clamp((p - LETTER_AT - i * LETTER_STEP) / LETTER_LEN))
      el.style.transform = `translateY(${(1 - t) * 105}%)`
    })
    const s = ease(p)
    sun.style.opacity = String(s)
    sun.style.transform = `translateX(-50%) scale(${0.6 + 0.4 * s})`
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
