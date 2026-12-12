import type { ReactNode } from 'react'

/** The shared demo group every new visitor can join. It rebuilds every night. */
export const DEMO_CODE = 'LEAPUP'

export function Arrow() {
  return (
    <span className="arrow" aria-hidden="true">
      →
    </span>
  )
}

/** The "Step up" mark: two blocks, the second a level higher, like a ladder rung. Each dare is one step up. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="14 14 92 92" aria-hidden="true">
      <rect x="14" y="62" width="44" height="44" rx="11" fill="currentColor" />
      <rect x="62" y="14" width="44" height="44" rx="11" fill="var(--accent, #E4F222)" />
    </svg>
  )
}

export function Hero({ eyebrow, children }: { eyebrow?: string; children: ReactNode }) {
  return (
    <div className="hero">
      <p className="wordmark">
        <Mark className="wordmark-mark" />
        Leap
      </p>
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="hero-title">{children}</h1>
      </div>
    </div>
  )
}
