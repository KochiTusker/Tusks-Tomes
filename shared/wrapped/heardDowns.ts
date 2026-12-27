// Going down, as said at the table, for evenings whose dice don't show it.
// Only ever a suggestion: "I'm down" also means "I'd like to", so the wordings
// are strict and the user decides.

import type { DownMoment } from '../contracts/campaignTally.js'
import { plainName } from '../rolls/names.js'
import type { Table, Turn } from './voices.js'
import { exchange, textId, turnsWith } from './words.js'

const OWN_WORDS = [
  /\b(i['’]?m|i am|i go|i fall|i drop) (now )?(unconscious|(down )?(to|at|on) (zero|0)( hit points| hp)?)\b/i,
  /\b(i['’]?m|i am) (making|rolling) (a )?death sav/i,
  /\bmy (first|second|third|next) death sav/i,
]
/** Every wording has one of these in it, and few turns do. */
const TELLING = ['unconscious', 'zero', '0', 'death']
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const gmWords = (hero: string) =>
  new RegExp(`\\b${escaped(hero)}\\b,? (you )?(is |are |goes |go |falls |fall |drops |drop )(now )?(unconscious|(down )?(to|at|on) (zero|0)\\b)`, 'i')

/** At most one a hero: without times, two mentions can't be told apart. */
export function heardDowns(turns: readonly Turn[], table: Table, session: string, heroes: readonly string[], known: ReadonlySet<string>): DownMoment[] {
  const candidates = turnsWith(turns, TELLING)
  return heroes.filter((h) => !known.has(h)).flatMap((hero): DownMoment[] => {
    const byGm = plainName(hero) ? gmWords(hero) : null
    const at = candidates.find((i) => {
      const t = turns[i]
      const voice = table.voiceOf(t.speaker)
      return voice.kind === 'gm' ? byGm?.test(t.text) : voice.kind === 'hero' && voice.name === hero && OWN_WORDS.some((w) => w.test(t.text))
    })
    if (at === undefined) return []
    return [{
      id: `heard:${textId(`${hero}\n${turns[at].text}`)}`,
      session,
      voice: { kind: 'hero', name: hero },
      lines: exchange(turns, at, table),
      from: 'words',
      place: 'unclear',
      check: true,
      byHand: false,
    }]
  })
}
