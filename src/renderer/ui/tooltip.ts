/**
 * Hover labels for any element with data-tip="…". One label element per window,
 * placed under the element (or above it with class "tip-up") and kept inside
 * the window, so a button at the edge never gets its label cut off. Native
 * tooltips don't show in windows that never take focus, so this replaces them.
 */
const DELAY_MS = 350
const GAP = 6
const MARGIN = 6

export function installTooltips(): void {
  const tip = document.createElement('div')
  tip.className = 'tip'
  tip.setAttribute('role', 'tooltip')
  document.body.appendChild(tip)

  /** The labelled element under the pointer. */
  let target: HTMLElement | null = null
  let timer: number | undefined

  const hide = () => {
    clearTimeout(timer)
    tip.classList.remove('show')
  }

  const show = () => {
    const el = target
    const text = el?.dataset['tip']
    if (!el || !el.isConnected || !text) return hide()
    tip.textContent = text
    const r = el.getBoundingClientRect()
    const vw = document.documentElement.clientWidth
    const vh = window.innerHeight
    tip.style.maxWidth = `${vw - MARGIN * 2}px`
    const w = tip.offsetWidth
    const h = tip.offsetHeight
    const x = Math.max(MARGIN, Math.min(r.left + r.width / 2 - w / 2, vw - w - MARGIN))
    const below = r.bottom + GAP
    const above = r.top - GAP - h
    const preferUp = el.classList.contains('tip-up')
    let y = preferUp ? above : below
    if (preferUp && y < 2) y = below
    else if (!preferUp && y + h > vh - 2 && above >= 2) y = above
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    tip.classList.add('show')
  }

  document.addEventListener('mouseover', (e) => {
    const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]') ?? null
    if (el === target) return
    hide()
    target = el
    if (el) timer = window.setTimeout(show, DELAY_MS)
  })
  document.addEventListener('mouseout', (e) => {
    if (e.relatedTarget) return
    hide()
    target = null
  })
  // a label that changes under the pointer ("Copy" to "Copied") shows straight away
  new MutationObserver((records) => {
    if (records.some((r) => r.target === target)) show()
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-tip'] })
  document.addEventListener('mousedown', hide, true)
  document.addEventListener('keydown', hide, true)
  document.addEventListener('scroll', hide, true)
  window.addEventListener('blur', hide)
}
