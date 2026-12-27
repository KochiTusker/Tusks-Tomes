// Before something stops being tracked: what that means, and a way back.

import { useRef, type ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/platform/ui/dialog'

export const NOT_TRACKED = 'crimes, romances, promises, last words, heroes going down, the funniest scenes and what you asked the AI to look for'

export function ReallyOff({ asking, title, off, onKeep, onOff, children }: {
  asking: boolean
  title: string
  /** The button that switches it off. */
  off: string
  onKeep: () => void
  onOff: () => void
  children: ReactNode
}) {
  const keep = useRef<HTMLButtonElement>(null)
  /** The switch, which has no other tie to this. */
  const pressed = useRef<Element | null>(null)
  return (
    <Dialog open={asking} onOpenChange={(open) => !open && onKeep()}>
      <DialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          pressed.current = document.activeElement
          keep.current?.focus()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          if (pressed.current instanceof HTMLElement) pressed.current.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2">{children}</div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onOff}>
            {off}
          </Button>
          <Button ref={keep} onClick={onKeep}>Keep it on</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
