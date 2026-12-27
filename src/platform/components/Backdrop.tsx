import { useEffect, useRef } from 'react'

const STEP_MS = 100

/** The moving background, behind everything and ignored by screen readers:
 *  embers that rise, and "will o' wisp" orbs that wander in three colours.
 *  Drawn in CSS (src/index.css) and moved on ten times a second from here:
 *  left to itself the browser redraws all of it as often as the screen can,
 *  which keeps a processor core busy for as long as the page is open. */
export function Backdrop() {
  const field = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Everything moves in the same moment, so ten redraws a second is all there is.
    const moving = field.current
    if (typeof moving?.getAnimations !== 'function') return
    const timer = window.setInterval(() => {
      if (document.hidden) return
      for (const animation of moving.getAnimations({ subtree: true })) {
        if (animation.playState === 'running') animation.pause()
        animation.currentTime = Number(animation.currentTime ?? 0) + STEP_MS
      }
    }, STEP_MS)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <div ref={field} className="contents">
      <div className="ember-field" aria-hidden>
        <span /><span /><span /><span /><span />
      </div>
      <div className="wisp-veil" aria-hidden>
        <span />
        <span className="wisp-ember" />
        <span className="wisp-silver" />
        <span />
        <span className="wisp-ember" />
        <span className="wisp-silver" />
        <span />
      </div>
    </div>
  )
}
