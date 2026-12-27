// What is filmed of a story, card by card. Nobody can press anything in a
// video, so a question is asked and then answered, and each hero gets a card.

import type { CardBody } from '@shared/contracts/madeWrapped'
import { MAX_CARD_SECONDS, VIDEO_FPS } from '@shared/contracts/wrappedVideo'
import { exampleOf, type Told } from '@shared/wrapped/tell'
import { hasSheet } from './words'

/** `at`: the card's place in the story, which decides its colours. */
export type Shot = { told: Told; at: number; picked: number | null; seconds: number }

const QUICKEST = 3
const SETTLING = 1.2
const WORDS_A_SECOND = 3.8
/** To say it out loud before the answer is given. */
const TO_GUESS = 2

/** More of an exchange than this is too small to read, and too long to wait for. */
const MOST_WORDS = 70

const count = (texts: readonly string[]) => texts.join(' ').trim().split(/\s+/).length
/** Only what is read: not which kind of thing it is. */
const textsIn = (v: unknown): string[] =>
  typeof v === 'object' && v ? Object.entries(v).flatMap(([k, inside]) => (k === 'is' || k === 'kind' || k === 'events' ? [] : textsIn(inside))) : typeof v === 'string' || typeof v === 'number' ? [String(v)] : []
/** A single line is its headline. */
const shown = (body: CardBody) => body.is !== 'exchange' || hasSheet(body.lines)
/** A rope is looked at, and what is quoted large is in the exchange too. */
const words = ({ kicker, headline, under, body }: Told) =>
  count([kicker, ...(shown(body) && body.is === 'exchange' ? [] : [headline]), under, ...(shown(body) && body.is !== 'pegs' ? textsIn(body) : []), ...(body.is === 'rows' ? [exampleOf(body.events)?.text ?? ''] : [])])

/** The line it is about with one beside it, and as many more around it as can
 *  be read in time. */
function readable<T extends { text: string; counted?: unknown }>(lines: readonly T[]): T[] {
  let from = Math.max(0, lines.findIndex((l) => l.counted))
  let to = from + 1
  const fits = (a: number, b: number) => a >= 0 && b <= lines.length && (b - a <= 2 || count(lines.slice(a, b).map((l) => l.text)) <= MOST_WORDS)
  for (;;) {
    if (fits(from, to + 1)) to += 1
    else if (fits(from - 1, to)) from -= 1
    else return lines.slice(from, to)
  }
}

const shot = (told: Told, at: number, picked: number | null = null, extra = 0): Shot => {
  const seconds = Math.min(MAX_CARD_SECONDS, Math.max(QUICKEST, SETTLING + words(told) / WORDS_A_SECOND) + extra)
  return { told, at, picked, seconds: Math.round(seconds * VIDEO_FPS) / VIDEO_FPS }
}

/** `campaign` is on the first card, as a video has nothing around it that says
 *  whose it is. */
export function shotsOf(story: readonly Told[], campaign: string): Shot[] {
  return story.flatMap((told, at) => {
    const { body } = told
    if (told.card.kind === 'open' && campaign) return [shot({ ...told, kicker: `${campaign}: ${told.kicker}` }, at)]
    // Anything but the answer, which comes first: then the card says what it was.
    if (body.is === 'guess') return [shot(told, at, null, TO_GUESS), shot(told, at, body.choices.length - 1)]
    if (body.is === 'heroes') return body.heroes.map((hero, i) => shot({ ...told, ...(told.by !== 'you' && { headline: hero.hero, ...(i > 0 && { under: '' }) }), body: { is: 'heroes', heroes: [hero] } satisfies CardBody }, at))
    if (body.is === 'exchange') return [shot({ ...told, body: { ...body, lines: readable(body.lines) } }, at)]
    return [shot(told, at)]
  })
}

export const lengthOf = (shots: readonly Shot[]) => shots.reduce((n, s) => n + s.seconds, 0)

export const minutesAndSeconds = (seconds: number) => {
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
