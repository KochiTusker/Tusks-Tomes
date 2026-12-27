// The offer to go through a session's quotes by hand, and how far along it is.

import { Button, Card } from '@/platform/desk'
import { countChoices } from '@shared/engine/pipeline/quoteChoices'
import type { ExtrasOutput } from '@/features/pipeline'

const several = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** `isJustDone`: the count stands above it already. */
export function ChooseCard({ extras, isJustDone, onOpen }: { extras: ExtrasOutput; isJustDone?: boolean; onOpen: () => void }) {
  const { favourite, like, out, open } = countChoices(extras.quotes)
  const all = extras.quotes.length
  const kept = favourite + like
  const [title, text, button] = !extras.chosen
    ? open === all
      ? ['Choose your quotes', `Tomes found ${several(all, 'quote')}. Go through them one at a time: favourite, like or leave out. Your files then have only what you keep, favourites first. No AI, no cost.`, 'Choose quotes']
      : !open
        ? ['You have been through every quote', 'Your files change when you finish.', 'Finish']
        : [`${open} of ${several(all, 'quote')} to go`, 'Your place is saved. Your files change when you finish.', 'Carry on']
    : open > 0
      ? [`${several(open, 'new quote')} to go through`, 'Found since you chose. They are in no file until you decide.', 'Go through the new ones']
      : [
          kept ? `${several(favourite, 'favourite')} and ${like} more` : 'You left out every quote',
          `${kept ? 'Every file you save from here has only these, favourites first' : 'Files you save from here have no quotes'}, and so does the Obsidian note Tomes keeps. A file you saved before stays as it was.${out ? ` ${out} left out, below.` : ''}`,
          'Go through them again',
        ]
  const isDone = extras.chosen && !open
  return (
    <Card title={isJustDone && isDone ? 'Your files from now on' : title} lead={!isDone}>
      <p>{text}</p>
      <Button go={!isDone} onClick={onOpen}>
        {button}
      </Button>
    </Card>
  )
}
