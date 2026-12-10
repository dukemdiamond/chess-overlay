/** "about 20 s" / "about 3 min": rough on purpose, like any estimate. */
export function aboutTime(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `about ${s < 10 ? s : Math.round(s / 5) * 5} s`
  const m = Math.round(s / 60)
  return `about ${m} min`
}
