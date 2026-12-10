/**
 * The Rooky rook, drawn from site/assets/rooky.svg. The body takes the text
 * colour and the face is cut out in `faceColor`, so it works in light and dark.
 */
export function RookMark({ size = 18, className, faceColor = 'var(--side)' }: { size?: number; className?: string; faceColor?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 103 144"
      width={(size * 103) / 144}
      height={size}
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12.5 0H21.5A5.5 5.5 0 0 1 27 5.5V14.5A4.5 4.5 0 0 0 31.5 19H37A4.5 4.5 0 0 0 41.5 14.5V5.5A5.5 5.5 0 0 1 47 0H56A5.5 5.5 0 0 1 61.5 5.5V14.5A4.5 4.5 0 0 0 66 19H71.5A4.5 4.5 0 0 0 76 14.5V5.5A5.5 5.5 0 0 1 81.5 0H90.5A5.5 5.5 0 0 1 96 5.5V33A5.5 5.5 0 0 1 90.5 38.5H12.5A5.5 5.5 0 0 1 7 33V5.5A5.5 5.5 0 0 1 12.5 0Z" />
      <path d="M22.4 49.5H80.6L89.2 109.5H13.8Z" stroke="currentColor" strokeWidth="8" strokeLinejoin="round" />
      <rect x="0" y="120" width="103" height="24" rx="6" />
      <circle cx="34.3" cy="74.9" r="4.2" style={{ fill: faceColor }} />
      <circle cx="68.8" cy="74.9" r="4.2" style={{ fill: faceColor }} />
      <path d="M44.3 83.3Q51.6 88.6 59 83.3" fill="none" strokeWidth="3" strokeLinecap="round" style={{ stroke: faceColor }} />
    </svg>
  )
}
