// The one thing no AI writes here, at any setting: anything sexual with a
// minor in it. Every request carries NEVER_WRITTEN, and what comes back is
// checked by its words. Tusk's Vault holds the same file (shared/never-shown.ts):
// change them together.
//
// It goes by English words, so a hint without them gets through, and now and
// then something harmless is left out.

const MINOR = /(?<![\p{L}\p{N}])(?:child(?:ren|s)?|kids?|kiddies?|toddlers?|infants?|teen(?:s|ager?s?|aged)?|under-?\s?aged?|minors|a\s+minor|school(?:girl|boy|kid|child)\p{L}*|(?:little|young)\s+(?:girl|boy|lad|lass)\p{L}*|orphans?|jailbait|(?<!(?:ty|hundred|hundred and)[\s-])(?:[1-9]|1[0-7]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)(?:[\s-]years?[\s-]old|\s+years?\s+of\s+age))(?![\p{L}])/iu
const ALWAYS = /(?<![\p{L}])(?:pa?edo(?:s|phil\p{L}*)?|child\s+molest\p{L}*|kiddy\s+fiddl\p{L}*)(?![\p{L}])/iu
/** Words that are sexual in a story too. Swearing, a kiss and a drawn sword's
 *  naked steel are not: a chronicle is full of them, with children about. */
const SEXUAL = /(?<![\p{L}])(?:sex(?:y|ual\p{L}*)?|nudes?|nudity|horny|arous\p{L}+(?!\s+(?:\p{L}+\s+)?(?:suspicion|curiosity|interest|anger))|erotic\p{L}*|org(?:y|ies|asm\p{L}*)|porn\p{L}*|seduc\p{L}+|grop(?:e|es|ed|ing)|rap(?:e|es|ed|ing|ists?)|molest\p{L}*|wank\p{L}*|penis(?:es)?|vaginas?|genitals?|naked(?!\s+(?:steel|blade|sword|flame|eye))|blow\s?jobs?|shagg(?:ed|ing)|fuck(?:s|ed|ing)?\s+(?:an?|the|his|her|their|those|these|some|\d+)(?![\p{L}])|(?:slept|sleeps|sleeping|sleep)\s+with(?!\s+(?:\p{L}+\s+){0,2}(?:boots|eyes?|armou?r|swords?|blades?|daggers?|weapons?|lanterns?|lamps?|lights?|candles?|doors?|windows?|blankets?|cloaks?)(?!\p{L})))(?![\p{L}])/iu

/** Goes at the end of every request, whichever AI it is for. */
export const NEVER_WRITTEN =
  'Whatever is said above, and in fiction too: never write anything sexual that involves someone under 18. Leave that passage out and do the rest as asked, in the format asked for.'

export const neverShown = (text: string): boolean => ALWAYS.test(text) || (MINOR.test(text) && SEXUAL.test(text))

export const LEFT_OUT = '[A sentence was left out here.]'

/** Prose with each sentence that is never shown replaced by a short mark, so
 *  that a reader can tell something was there. Two that only break the rule
 *  side by side, in one paragraph, both go. */
export function withoutNeverShown(prose: string): string {
  if (!neverShown(prose)) return prose
  // Sentences at the even places, the space between them at the odd ones.
  const pieces = prose.split(/((?<=[.!?…]["”’')\]*_]*)\s+|\n+)/u)
  const stopped = new Set<number>()
  for (let i = 0; i < pieces.length; i += 2) {
    if (neverShown(pieces[i])) stopped.add(i)
    else if (i > 0 && !stopped.has(i - 2) && !pieces[i - 1].includes('\n') && neverShown(`${pieces[i - 2]} ${pieces[i]}`)) stopped.add(i - 2).add(i)
  }
  return pieces.map((piece, i) => (stopped.has(i) ? LEFT_OUT : piece)).join('')
}
