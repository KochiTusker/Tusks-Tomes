// What a group finds funny, as far as Tomes can know it without an AI: what the
// user said it is, else how the moments go that the table laughed at or kept.
// It decides the tone a Wrapped starts in and which cards go first, never what
// is on a card.

import { HUMOUR_LEVELS, type HumourIdea, type HumourLevel, type HumourTaste } from '../contracts/humourTaste.js'
import type { CardKind, MadeHumour, WrappedCard } from '../contracts/madeWrapped.js'
import type { WholeTally } from './tally.js'
import { hasStrong, isRude, plainly, touches } from './tone.js'

/** Fewer say nothing about a group. */
const ENOUGH = 8
/** Of the moments, from here on it is how they talk and not a slip. */
const OFTEN_STRONG = 0.25
const OFTEN_KIND = 0.4
const MAX_WORDS = 20

const GRIM = /(?<![\p{L}])(?:died|dying|dead|deaths?|corpses?|coffins?|graves?|graveyards?|funerals?|tombs?|bury|buried|murder(?:s|ed|er|ers)?|kill(?:s|ed|er|ing)?|blood|skulls?|skeletons?|widows?|hanged|beheaded)(?![\p{L}])/iu

/** Going a little too far, which is what Dark is about more than death is. */
const WRONG = /(?<![\p{L}])(?:murder(?:s|ed|er|ers|ing)?|kill(?:s|ed|er|ers|ing)?|stab(?:s|bed|bing)?|tortur(?:e|es|ed|ing)|poison(?:s|ed|ing)?|strangl(?:e|es|ed|ing)|behead(?:s|ed|ing)?|burn(?:s|ed|t|ing)?|blood|knife|knives|punch(?:es|ed|ing)?|throats?|kneecaps?|execut(?:e|es|ed|ing|ion)|hostages?|kidnap(?:s|ped|ping)?|ransoms?|blackmail(?:s|ed|ing)?|brib(?:e|es|ed|ing)|threaten(?:s|ed|ing)?|cults?|cultists?|sacrific(?:e|es|ed|ing)|prisoners?|surrender(?:s|ed|ing)?|sins?|guilty|hell|devils?|demons?)(?![\p{L}])/iu

/** A sentence about what they don't want names just that, and so does the list
 *  under one that ends in a colon. */
const NOT_WANTED = /(?<![\p{L}])(?:no|not|nor|never|none|nothing|without|avoid|hates?|dislikes?|neither|stop|tired\s+of|sick\s+of|fed\s+up|off[\s-]+limits|upset(?:s|ting)?|leave|(?:do|ca|wo|does|did|is|are|should)nt|skip|less|except|\p{L}+n't|cannot|nicht|kein\p{L}*|nie|ohne|pas|jamais|sans|sin|nunca|non|mai|senza|niet|geen|nao|sem)(?![\p{L}])/iu
/** Words about jokes, and not in one. */
const ABOUT_JOKES = /^(?:jok(?:e|es|ing)|humou?r|funn(?:y|iest)|laugh(?:s|ed|ing|ter)?|puns?|tables?|groups?|campaigns?|players?|characters?|part(?:y|ies)|heroe?s?|running|terrible|really|always|every(?:one|body|thing)?|anything|something|somebody|someone|things?|stuff|when|what|that|this|they|their|them|there|then|with|from|about|have|having|been|being|like[sd]?|love[sd]?|enjoys?|more|most|much|many|very|also|just|long|lots?|good|great|best|dark|crude|dirty|silly|time|times|will|would|your|ours?|which|where|after|before|over|into|because)$/

/** The words in the user's own notes that a moment can be known by. */
const wordsIn = (notes: string): string[] => [
  ...new Set(
    plainly(notes).toLowerCase().split(/\n\s*\n/)
      .flatMap((block) => {
        const sentences = block.split(/[.;!?\n]+|(?<![\p{L}])but(?![\p{L}])/u)
        const list = sentences.findIndex((s) => NOT_WANTED.test(s) && /:\s*$/.test(s))
        return (list < 0 ? sentences : sentences.slice(0, list)).filter((s) => !NOT_WANTED.test(s))
      })
      .flatMap((sentence) => sentence.match(/[\p{L}\p{N}]{4,}/gu) ?? [])
      .filter((word) => !ABOUT_JOKES.test(word)),
  ),
]

/** What the table laughed at, and what the Extras kept: each moment once. */
function funnyMoments({ moments, quotes, highlights }: WholeTally): string[] {
  const told = new Set<string>()
  const jests = highlights.filter((h) => h.kind === 'jest')
  return [...(moments.get('laughs') ?? []), ...quotes, ...jests].flatMap((m) => {
    const lines = m.lines.map((l) => l.text)
    const keys = lines.length ? lines.map((l) => `${m.session}\n${l}`) : [`${m.session}\n${'text' in m ? m.text : ''}`]
    const known = keys.some((k) => told.has(k))
    for (const k of keys) told.add(k)
    return known ? [] : [['text' in m ? m.text : '', ...lines].join('\n')]
  })
}

/** What a Wrapped starts from. The user's own setting always wins; a group that
 *  shows nothing clear starts Cheeky. A lack of swearing is never taken for
 *  Family-friendly: Tomes knows only the English words. */
export function humourOf(whole: WholeTally, taste: HumourTaste): MadeHumour {
  const funny = funnyMoments(whole)
  const found = wordsIn(taste.notes).map((word) => ({ word, has: funny.filter((m) => touches(m, [word])).length }))
  // One that is everywhere tells no moment from another, and one that is
  // nowhere yet may still be in what an AI finds.
  const words = found.filter(({ has }) => has <= Math.max(3, funny.length / 4)).sort((a, b) => Number(b.has > 0) - Number(a.has > 0)).slice(0, MAX_WORDS).map(({ word }) => word)

  const all = whole.quotes.length
  const called = (kind: string) => whole.quotes.filter((q) => q.kind === kind).length
  const often = (kind: string) => all >= ENOUGH && called(kind) >= all * OFTEN_KIND
  const daft = !taste.ideas.length && often('stupid')
  const ideas: HumourIdea[] = daft ? ['absurd-plans'] : taste.ideas
  if (taste.level) return { level: taste.level, from: 'setting', why: '', ideas, words }

  const strong = funny.filter(hasStrong).length
  const quotes = (kind: string, are: string) => `${called(kind)} of the ${all} quotes kept are ${are}`
  if (funny.length >= ENOUGH && strong >= funny.length * OFTEN_STRONG) {
    return { level: 'filthy', from: 'table', why: `${strong} of the ${funny.length} moments you laughed at or kept have strong language in them`, ideas, words }
  }
  if (often('dark')) return { level: 'dark', from: 'table', why: quotes('dark', 'dark ones'), ideas, words }
  return daft ? { level: 'cheeky', from: 'table', why: quotes('stupid', 'gloriously stupid'), ideas, words } : { level: 'cheeky', from: 'none', why: '', ideas, words }
}

const LIKED_IN: Record<HumourLevel, readonly CardKind[]> = {
  // What they said themselves, or a story with so much left out is mostly numbers.
  family: ['adopted', 'misname', 'odd_line', 'scene', 'laugh', 'jest', 'quote'],
  cheeky: [],
  dark: ['last_words', 'crime', 'kill'],
  filthy: ['swearing', 'romance', 'kill', 'best_turn'],
}
const LIKED_BY: Partial<Record<HumourIdea, readonly CardKind[]>> = {
  'dad-jokes': ['misname', 'jest'],
  'dry-wit': ['quote', 'last_words'],
  wordplay: ['misname', 'jest'],
  'pop-culture': ['odd_line'],
  'office-humour': ['odd_line', 'argument'],
  slapstick: ['adopted', 'scene', 'kill'],
  'absurd-plans': ['scene', 'crime', 'odd_line'],
  'gallows-humour': ['last_words', 'kill'],
  'gross-out': ['kill'],
  'running-jokes': ['joke'],
}

type Humour = Pick<MadeHumour, 'level' | 'ideas' | 'words'>

/** The kind of dark a moment is. They take turns, as ten jokes about a coffin
 *  are one joke. */
export const darkness = (text: string): 'death' | 'wrong' | 'rude' | null => (WRONG.test(text) ? 'wrong' : GRIM.test(text) ? 'death' : isRude(text) ? 'rude' : null)

/** How well a moment goes with it: 0 is as well as any, below it not at all. */
export function suits(text: string, { level, ideas, words }: Humour): number {
  if (level === 'family' && isRude(text)) return -5
  const crude = level === 'filthy' || (level !== 'family' && ideas.includes('gross-out'))
  const grim = level !== 'family' && ideas.includes('gallows-humour')
  return (words.length > 0 && touches(text, words) ? 2 : 0) + (crude && isRude(text) ? 1 : 0) + (level === 'filthy' && hasStrong(text) ? 1 : 0) + (level === 'dark' ? { wrong: 2, death: 1, rude: 1, none: 0 }[darkness(text) ?? 'none'] : 0) + (grim && GRIM.test(text) ? 1 : 0)
}

/** Its place in the queue for a Wrapped in this tone: twice as far to the front
 *  for each thing about it that they like. The opening and the heroes
 *  always come first. */
export function rankIn({ kind, rank, what, body }: WrappedCard, humour: Humour): number {
  if (kind === 'open' || kind === 'heroes') return rank
  const text = [what ?? '', ...(body.is === 'exchange' || body.is === 'said' ? body.lines.map((l) => l.text) : [])].join('\n')
  const liked = LIKED_IN[humour.level].includes(kind) || humour.ideas.some((idea) => LIKED_BY[idea]?.includes(kind))
  return Math.max(2 + rank / 1000, rank / 2 ** (suits(text, humour) + (liked ? 1 : 0)))
}

/** Why it starts in the tone it does, for the user. */
export function whyThisTone({ level, from, why }: MadeHumour): string {
  const { label } = HUMOUR_LEVELS.find((l) => l.id === level)!
  if (from === 'setting') return `It starts on ${label}, as you chose under What you find funny.`
  if (from === 'table') return `It starts on ${label} because of your table: ${why}.`
  return `It starts on ${label}, as Tomes saw no clear taste in these sessions. Say yours under What you find funny, and the next one starts there.`
}
