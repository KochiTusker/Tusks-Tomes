// What Tomes says now and then while the user goes through their quotes. Never
// anything they need to know.

import type { QuoteChoice } from '@shared/engine/pipeline/types'

const QUIPS: Record<QuoteChoice, readonly string[]> = {
  favourite: ['Carved into the tavern wall.', 'The bards have been told.', 'Nobody will ever live this down.', 'Tusk snorted ale at that one.', 'That goes on somebody’s gravestone.', 'Read this one out loud. Do the voice.'],
  like: ['Into the satchel.', 'A solid 15 on the dice.', 'Tusk nods, slowly.'],
  out: ['The goblins can have it.', 'You had to be there. You were, and still no.', 'Rolled a 1 for comedy.', 'Not even the bard would sing it.'],
}
/** Every so many, so that it stays a surprise. A favourite always gets one. */
const EVERY = 4

/** After `n` decisions, the last of them `choice`. */
export function quipFor(n: number, choice: QuoteChoice | undefined): string {
  if (!choice || (choice !== 'favourite' && n % EVERY)) return ''
  const list = QUIPS[choice]
  return list[(choice === 'favourite' ? n : n / EVERY) % list.length]
}

/** At the end, by how it went. */
export function lastWord({ favourite, like, out }: Record<QuoteChoice, number>): string {
  if (!favourite && !like) return 'Not one. A hard table to please.'
  if (!out) return 'Kept every single one. Tusk admires the loyalty.'
  if (!favourite) return 'No favourites. The bards will have to try harder next week.'
  return favourite > like ? 'Tusk needs a bigger tavern wall.' : 'Tusk raises a mug to the favourites.'
}
