// The cards the user's AI would not word, and a way to ask another of their AIs
// for those.

import type { MadeWrapped } from '@shared/contracts/madeWrapped'
import { lettersToWord, refusedCards } from '@shared/engine/pipeline/wordCards'
import type { Made } from '../hooks/useMade'
import { plural } from '../lib/words'
import { AnotherAi } from './AnotherAi'

type Props = { made: MadeWrapped; word: Made['word']; wording: boolean; looks: number }

export function RefusedCards({ made, word, wording, looks }: Props) {
  const cards = refusedCards(made)
  if (!cards.length || wording) return null
  return (
    <div className="space-y-3 border-t border-border pt-3" data-refused-cards>
      <p className="text-sm">Your AI refused or skipped {cards.length === 1 ? 'this card' : `these ${plural(cards.length, 'card')}`}. Tomes&apos; own words are on {cards.length === 1 ? 'it' : 'them'}:</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">{cards.map((t) => <li key={t.card.id}>{t.headline}</li>)}</ul>
      <AnotherAi letters={lettersToWord(made, cards)} work="wording" one={cards.length === 1} said={cards.length === 1 ? 'Ask it for this card' : 'Ask it for these cards'} start={word} looks={looks}>
        {' '}It gets {cards.length === 1 ? 'this card' : 'these cards'} and up to five spare moments.
      </AnotherAi>
    </div>
  )
}
