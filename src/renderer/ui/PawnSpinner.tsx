/** A pawn that turns in place, for anything that takes more than a moment. */
export function PawnSpinner({ size = 56 }: { size?: number }) {
  return (
    <span className="pawn-spin" style={{ width: size, height: size }} aria-hidden>
      <svg viewBox="0 0 45 45" width={size} height={size}>
        <path
          d="M22.5 9c-2.2 0-4 1.8-4 4 0 .9.3 1.7.8 2.4-1.9 1.1-3.3 3.2-3.3 5.6 0 2 .9 3.8 2.4 5-3 1.1-7.4 5.6-7.4 13.5h23c0-7.9-4.4-12.4-7.4-13.5 1.5-1.2 2.4-3 2.4-5 0-2.4-1.4-4.5-3.3-5.6.5-.7.8-1.5.8-2.4 0-2.2-1.8-4-4-4z"
          fill="currentColor"
          stroke="rgba(0,0,0,0.35)"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}
