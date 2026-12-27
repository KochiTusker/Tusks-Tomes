// A button that sends something to the user's AI, with what that costs beside it.

import { useState, type ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import type { OtherAi } from '@shared/contracts/madeWrapped'
import { useCost } from '../hooks/useCost'
import { NeedsAnAi } from './NotReadYet'
import type { PaidWork } from '../lib/readingCost'

export function PaidButton({ letters, work, said, quiet, starting, looks, other, start, children }: {
  /** How much is sent. */
  letters: number
  work: PaidWork
  said: string
  quiet?: boolean
  starting: boolean
  /** How often the page was opened. */
  looks: number
  /** The same one each time, unless it changes. */
  other?: OtherAi
  start: () => Promise<void>
  children?: ReactNode
}) {
  const { cost, agree } = useCost(letters, work, looks, other)
  const [pressed, setPressed] = useState(false)
  const press = async () => {
    setPressed(true)
    await agree(() => start())
    setPressed(false)
  }
  return (
    <div className="space-y-2">
      {/* Above the button, so that a phone has it on screen when the button is. */}
      {cost && !cost.ready ? (
        <NeedsAnAi gone={cost.gone} />
      ) : (
        <p className="text-sm text-muted-foreground">
          <span>{cost?.said}</span>
          {cost && children}
        </p>
      )}
      <Button {...(quiet && { size: 'sm', variant: 'outline' })} disabled={!cost?.ready || starting || pressed} onClick={() => void press()}>
        {starting ? 'Starting…' : said}
      </Button>
    </div>
  )
}
