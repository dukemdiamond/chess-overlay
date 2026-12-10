import { useState, type PointerEvent as ReactPointerEvent } from 'react'

/**
 * A column width the user sets by dragging a divider, kept in localStorage.
 * `grow` says which way the pointer moves to make the column wider.
 */
export function useDragWidth(key: string, initial: number, min: number, max: number, grow: 'right' | 'left') {
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)))
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key))
    return saved > 0 ? clamp(saved) : initial
  })

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startWidth = width
    let last = startWidth
    const move = (ev: PointerEvent) => {
      last = clamp(startWidth + (grow === 'right' ? ev.clientX - startX : startX - ev.clientX))
      setWidth(last)
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      localStorage.setItem(key, String(last))
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const reset = () => {
    localStorage.removeItem(key)
    setWidth(initial)
  }

  return { width, onPointerDown, reset }
}
