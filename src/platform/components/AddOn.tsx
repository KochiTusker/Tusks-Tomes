// One add-on in Settings: a switch, and what it brings once it is on.

import { useId, type ReactNode } from 'react'

interface Props {
  title: ReactNode
  about: string
  on: boolean
  busy: boolean
  onSwitch: (on: boolean) => void
  /** Shown while it is on. */
  children?: ReactNode
}

export function AddOn({ title, about, on, busy, onSwitch, children }: Props) {
  const id = useId()
  return (
    <section className="desk-card" aria-labelledby={`${id}title`}>
      <label className="desk-check">
        <input
          type="checkbox"
          role="switch"
          aria-labelledby={`${id}title`}
          aria-describedby={`${id}about`}
          checked={on}
          disabled={busy}
          onChange={(e) => onSwitch(e.target.checked)}
        />
        <span>
          <strong id={`${id}title`}>{title}</strong>
          <span className="desk-quiet" id={`${id}about`}>
            {about}
          </span>
        </span>
      </label>
      {on && children && <div className="mt-3 space-y-3 border-t border-border pt-4">{children}</div>}
    </section>
  )
}
