// The words on Campaign Wrapped's cards, by the user's own AI.
//
// It gets each card's facts as {placeholders} and answers with words that hold
// them. A number, a name or a quotation of its own, or a joke about something
// the table asked to leave alone, or a missing fact that is nowhere else on the
// card, and that card keeps Tomes' words: a wrong
// fact can't be laughed off, a plain card can.

import type { HumourTaste } from '../../contracts/humourTaste.js'
import { howNote } from '../../contracts/lineHow.js'
import { MAX_HEADLINE, MAX_UNDER, type CardWords, type MadeWrapped } from '../../contracts/madeWrapped.js'
import { filled, namesAny, neverOn, tell, type Told } from '../../wrapped/tell.js'
import { rankIn } from '../../wrapped/humour.js'
import { about } from '../../wrapped/telling.js'
import { inTone, isRude, touches } from '../../wrapped/tone.js'
import type { RunSession } from '../routing/sessions.js'
import { askInParts, asideRoute } from './askInParts.js'
import { wordCards as cloudPrompt, wordCardsLocal } from './prompts.js'

/** Cards asked about at once. More, and a small model loses its place. */
const AT_ONCE = 15
const AT_ONCE_LOCAL = 5
/** What it declines is asked again in parts this small, so that one card costs
 *  no other its words. */
const AGAIN = [4, 1]
const AGAIN_LOCAL = [1]
const MAX_SHOWN = 900
const MAX_JOKES = 5
const MAX_JOKE = 400

/** The cards an AI can add something to: one that is told to the table, and
 *  that the user has not put into words. */
export const cardsToWord = (made: MadeWrapped): Told[] => tell(made).filter((t) => (t.shown || t.asks) && !t.card.gm && t.by !== 'you' && t.card.kind !== 'heroes')

/** The ones it would not word when it was last asked, and nobody has since. */
export const refusedCards = (made: MadeWrapped): Told[] => cardsToWord(made).filter((t) => t.by === 'tomes' && made.refused?.[made.tone]?.includes(t.card.id))

/** Not how bad a crime was: the words stay when that one is dropped. */
function shown({ body }: Told): string {
  switch (body.is) {
    case 'numbers':
      return body.numbers.map((n) => `${n.count} ${n.label}`).join(', ')
    case 'rows':
      return body.rows.map((r) => `${r.name}: ${r.count}${r.of !== undefined ? ` (${r.of})` : ''}`).join(', ')
    case 'exchange':
      return body.lines.map((l) => `${l.voice.name || 'Someone'}${howNote(l.how)}: ${l.text}`).join('\n')
    case 'said':
      return body.lines.map((l) => `${l.when}, ${l.voice.name || 'Someone'}: ${l.text}`).join('\n')
    case 'pegs':
      return `said in ${body.sessions.filter((s) => s.count).length} of ${body.sessions.length} sessions`
    case 'guess':
      return `a quiz, so don't give the answer away: ${body.choices.map((c) => c.what).join(', ')}`
    case 'vote':
      return `the table votes for one: ${body.nominees.map((n) => `${n.name} (${n.what})`).join('; ')}`
    case 'heroes':
      return body.heroes.map((h) => h.hero).join(', ')
  }
}

/** The facts that are on the card in its words alone, so they have to stay. */
function needed({ card, body, filler }: Told): string[] {
  const alone = body.is === 'exchange' && body.lines.length === 1 && filler.line !== undefined
  return [
    ...(filler.what !== undefined && card.kind !== 'open' ? ['{what}'] : []),
    ...(alone && filler.what === undefined ? ['{line}', ...(filler.who !== undefined ? ['{who}'] : [])] : []),
  ]
}

/** One card as the AI reads it. */
export function asked(told: Told): string {
  const { card, filler, own } = told
  const keep = needed(told)
  return [
    `## ${card.id}`,
    `About: ${about(card.kind)}`,
    `Shows: ${shown(told).slice(0, MAX_SHOWN)}`,
    `Facts: ${Object.entries(filler).map(([k, v]) => `{${k}} = ${v}`).join('; ') || 'none'}`,
    ...(keep.length ? [`Must hold: ${keep.join(' and ')}`] : []),
    `Now says: ${own.headline}${own.under && ` / ${own.under}`}`,
  ].join('\n')
}

const OWN_NUMBER = /\p{N}|(?<![\p{L}])(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\p{L}+teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|(?:m|b|tr)illions?|dozens?|half|quarter|twice|thrice|double|triple|quadruple|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\p{L}+(?:teen|tie)th|hundredth|thousandth|zero|couple|pair|both|once)(?![\p{L}])/iu
const OWN_QUOTE = /["“”«»‘]|(?:^|\s)'\p{L}/u
/** A capital in the middle of a sentence is somebody's name, unless the card
 *  has the word too. */
const ownName = (template: string, seen: string) =>
  [...template.replace(/\{\w+\}/g, 'x').matchAll(/(?<=[^.!?:…\s]\s+|[(\[/*—–])\p{Lu}[\p{L}'’-]*/gu)].some(([word]) => !/^I(?:['’]|$)/.test(word) && !seen.includes(word.toLowerCase()))

/** Moments that are on no card and show what this group laughs at, so that the
 *  AI jokes as they do. None the user took out, or was still to say yes to. */
export function theirJokes(made: MadeWrapped): string {
  return tell(made)
    .filter((t) => !t.shown && !t.asks && !t.kept && !t.card.ask && made.show[t.card.id] !== false && t.body.is === 'exchange' && t.body.lines.length > 0)
    .sort((a, b) => rankIn(a.card, { ...made.humour, level: made.tone }) - rankIn(b.card, { ...made.humour, level: made.tone }))
    .slice(0, MAX_JOKES)
    .map((t) => shown(t).slice(0, MAX_JOKE))
    .join('\n\n')
}

/** How much of the sessions the AI is sent, for saying what it costs. */
export const lettersToWord = (made: MadeWrapped, cards = cardsToWord(made)): number => {
  return cards.length ? theirJokes(made).length + cards.reduce((n, t) => n + asked(t).length, 0) : 0
}

/** What no words of its own may call a crime (GRADE_NAMES, FAMILY_GRADES),
 *  however it is spelt. */
const GRADES = ['petty', 'serious crime', 'serious offen', 'hanging offen', 'hanging-offen', 'war crim', 'war-crim', 'warcrim', 'very naughty', 'grounded forever']

/** What it wrote for a card, if it holds up. */
export function readWords(answer: unknown, told: Told, { tone, never, heroes }: Pick<MadeWrapped, 'tone' | 'never' | 'heroes'>): CardWords | null {
  const { filler } = told
  const { headline, under } = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>
  if (typeof headline !== 'string' || !headline.trim() || (under !== undefined && under !== null && typeof under !== 'string')) return null
  const words: CardWords = { headline: headline.trim(), under: (under ?? '').trim() }
  const own = `${words.headline}\n${words.under}`.replace(/\{\w+\}/g, '')
  const seen = `${asked(told)}\nGM DM`.toLowerCase()
  const [first, second] = [filled(words.headline, filler), filled(words.under, filler)]
  if (first === null || second === null || first.length > MAX_HEADLINE || second.length > MAX_UNDER) return null
  if (/[{}]/.test(own) || OWN_NUMBER.test(own) || OWN_QUOTE.test(own) || ownName(words.headline, seen) || ownName(words.under, seen) || namesAny(own, heroes) || touches(own, never) || (told.card.kind === 'crime' && touches(own, GRADES)) || neverOn(told.card, own) || (tone === 'family' && isRude(own))) return null
  if (needed(told).some((fact) => !words.headline.includes(fact) && !words.under.includes(fact))) return null
  return { headline: inTone(words.headline, tone), under: inTone(words.under, tone) }
}

/** New words by card. What was declined or didn't hold up is not in it. `refused`:
 *  the cards it refused, or left out of its answers. */
export async function wordCards({ made, cards = cardsToWord(made), taste, session, signal }: {
  made: MadeWrapped
  cards?: readonly Told[]
  taste: HumourTaste
  session: RunSession | null
  signal: AbortSignal
}): Promise<{ words: Record<string, CardWords>; cards: number; refused: string[] }> {
  const { local } = asideRoute(session)
  const prompt = local ? wordCardsLocal : cloudPrompt
  const words: Record<string, CardWords> = {}
  // What nobody ticked, the table's own moments may have shown.
  const liked = taste.ideas.length ? taste : { ...taste, ideas: made.humour.ideas }
  const refused: Told[] = []
  const ask = async (left: readonly Told[], size: number, jokes: string): Promise<Told[]> => {
    const parts = Array.from({ length: Math.ceil(left.length / size) }, (_, i) => left.slice(i * size, (i + 1) * size))
    const declined: Told[] = []
    if (parts.length) {
      await askInParts({
        parts: parts.map((part) => part.map((t) => asked(t)).join('\n\n')),
        session,
        signal,
        called: 'Words for the cards',
        // Asking again is in smaller parts already.
        answers: jokes ? 'list' : undefined,
        prompt: (text) => prompt({ cards: text, tone: made.tone, taste: liked, jokes, never: made.never }),
        onAnswer: (answer, at, no) => {
          // On its own already, and without the spare moments: it means this card.
          if (no) (parts[at].length === 1 && !jokes ? refused : declined).push(...parts[at])
          const theirs = Array.isArray(answer?.cards) ? (answer.cards as ({ id?: unknown } | null)[]) : null
          // It may pass over a card, and that can be a way to refuse it: listed
          // with those, not asked again.
          if (theirs) refused.push(...parts[at].filter((t) => !theirs.some((one) => one?.id === t.card.id)))
          for (const one of theirs ?? []) {
            const told = parts[at].find((t) => t.card.id === one?.id)
            const own = told && readWords(one, told, made)
            if (own) words[told.card.id] = own
          }
        },
      })
    }
    return declined
  }
  let left = await ask(cards, local ? AT_ONCE_LOCAL : AT_ONCE, theirJokes(made))
  for (const size of local ? AGAIN_LOCAL : AGAIN) {
    // The spare moments may be what it declined. What it has written is kept
    // when it stops answering now.
    left = await ask(left, size, '').catch(() => left)
  }
  return { words, cards: cards.length, refused: [...refused, ...left].map((t) => t.card.id) }
}
