import { useEffect, useRef, useState } from 'react'
import { Copy } from 'lucide-react'
import { Button } from '@/platform/desk'
import { Button as SmallButton } from '@/platform/ui/button'

export interface MoreAction {
  label: string
  note?: string
  disabled?: boolean
  onPress: () => void
}

/** What is wanted now and then, behind one button. */
export const More = ({ actions }: { actions: readonly MoreAction[] }) => <Menu actions={actions} />

/** Copying one thing out of many: a small button in the corner of it, which
 *  asks where the copy is going. `of` tells it from its neighbours when read out. */
export const CopyMenu = ({ of, actions }: { of: string; actions: readonly MoreAction[] }) => <Menu copyOf={of} actions={actions} />

/** A menu opened low on the page is scrolled clear of the bar along the bottom
 *  of a phone. The empty strip under it leaves the last one room to scroll. */
const inView = (menu: HTMLElement | null) => menu?.scrollIntoView?.({ block: 'nearest' })

function Menu({ copyOf, actions }: { copyOf?: string; actions: readonly MoreAction[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = () => root.current?.querySelector('button')
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <div
      ref={root}
      className={copyOf ? 'relative' : 'min-[761px]:relative'}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        setOpen(false)
        button()?.focus()
      }}
    >
      {copyOf ? (
        <SmallButton variant="ghost" size="sm" className="min-h-11" aria-label={`Copy: ${copyOf}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Copy className="mr-1 h-4 w-4" />
          Copy
        </SmallButton>
      ) : (
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>
          More
        </Button>
      )}
      {open && (
        <ul
          ref={inView}
          className={`absolute max-[760px]:scroll-mb-28 max-[760px]:after:pointer-events-none max-[760px]:after:absolute max-[760px]:after:top-full max-[760px]:after:h-28 max-[760px]:after:w-px top-full z-10 list-none rounded-lg border border-border bg-popover p-1.5 shadow-lg ${
            copyOf ? 'right-0 w-52' : 'left-0 mt-2 w-full min-[761px]:w-80'
          }`}
        >
          {actions.map((a) => (
            <li key={a.label}>
              <button
                type="button"
                className="min-h-11 w-full rounded-md px-3 py-2 text-left hover:bg-muted disabled:text-muted-foreground disabled:hover:bg-transparent"
                disabled={a.disabled}
                onClick={() => {
                  button()?.focus()
                  setOpen(false)
                  a.onPress()
                }}
              >
                {a.label}
                {a.note && <span className="block text-sm text-muted-foreground">{a.note}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
