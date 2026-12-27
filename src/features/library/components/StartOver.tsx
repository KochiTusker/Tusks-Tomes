import { useState, type ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import { DESK } from '@/platform/lib/look'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'

/** Clears the finished run off the page. One the library does not hold, such
 *  as quotes taken without a chronicle, has no other copy, so it asks first. So
 *  does an edit nobody saved. */
export function StartOver({
  unsaved,
  editing = false,
  onStartOver,
  saveFirst,
  children,
}: {
  unsaved: boolean
  /** An edit is open on it. */
  editing?: boolean
  onStartOver: () => void
  /** The buttons that would keep it. */
  saveFirst: string
  /** The button to press. */
  children: (press: () => void) => ReactNode
}) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      {children(unsaved || editing ? () => setAsking(true) : onStartOver)}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{DESK ? 'Go on without saving?' : 'Start over without a saved copy?'}</DialogTitle>
            <DialogDescription>
              {unsaved
                ? `What is on this page is not in your library, so starting over deletes it. To keep it, use ${saveFirst} first.`
                : 'Your edit of this chronicle is still open. Going on loses what you typed; the chronicle stays in your library as it was.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAsking(false)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setAsking(false)
                onStartOver()
              }}
            >
              {DESK ? 'Go on without it' : 'Delete and start over'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
