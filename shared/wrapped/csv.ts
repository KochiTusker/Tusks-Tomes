// The tally as a spreadsheet: one row per thing counted in one session. It
// may be passed round the table, so it names heroes, never people
// (heroesOnly.ts).

import { howNote } from '../contracts/lineHow.js'
import type { CampaignTally, MomentLine, Voice } from '../contracts/campaignTally.js'
import type { HappenedRow } from '../contracts/foundMoments.js'
import { GRADE_NAMES, isGrade, KIND_NAMES } from './kinds.js'
import type { WholeTally } from './tally.js'

const COLUMNS = ['campaign', 'session', 'played', 'what', 'who', 'count', 'result', 'line', 'from']
type Cell = string | number | null | undefined

/** A cell that starts like a formula would be run as one. */
function cell(value: Cell): string {
  const text = typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(value) ? `'${value}` : String(value ?? '')
  return /[",;\t\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

const PRESENCE = { here: 'there', away: 'not there', ask: 'said very little', unknown: 'not known' } as const
const PLACES = { fight: 'in a fight', outside: 'outside a fight', unclear: 'not clear where' } as const

export function tallyCsv({ tally, moments, quotes, highlights, numbers, names }: WholeTally): string {
  const session = new Map(tally.sessions.map((s) => [s.id, s]))
  const who = (v: Voice) => (v.kind === 'unknown' ? 'not known' : v.name)
  const lines = (m: { lines: MomentLine[] }) => m.lines.map((l) => `${who(l.voice)}${howNote(l.how)}: ${l.text}`).join(' / ')

  const rows: Cell[][] = []
  const add = (id: string, ...rest: Cell[]) => {
    const s = session.get(id)
    rows.push([tally.campaign, s?.sessionNumber || '', s?.playedOn, ...rest])
  }
  for (const h of tally.heroes) for (const a of h.attendance) add(a.session, 'Attendance', h.name, a.state === 'here' ? 1 : a.state === 'away' ? 0 : '', PRESENCE[a.state], '', a.byHand ? 'you' : 'transcript')
  if (!tally.list.off.includes('hours')) for (const s of tally.sessions) if (s.minutes) add(s.id, 'Minutes played', '', s.minutes, s.recorded ? 'without the breaks between recordings' : '', '', 'session')
  for (const g of tally.gaps) add(g.session, 'Days since the session before', '', g.days, '', '', 'session')
  for (const q of quotes) for (const hero of q.heroes) add(q.session, 'Quoted', hero, 1, '', lines(q), 'extras')
  for (const h of highlights) add(h.session, h.kind === 'jest' ? 'Jest' : 'Gore', '', 1, h.text, lines(h), 'extras')
  for (const n of numbers) add(n.session, n.what, n.hero, n.amount, '', '', n.from)
  for (const d of tally.downs) add(d.session, 'Went down', d.voice.name, d.check ? '' : 1, d.check ? 'to check' : PLACES[d.place], lines(d), d.byHand ? 'you' : d.from === 'dice' ? 'Foundry' : 'transcript')
  for (const m of moments.get('laughs') ?? []) add(m.session, 'The table laughed', who(m.voice), 1, '', lines(m), 'recording')
  const ownName = (id: string) => names.text(tally.list.counters.find((x) => x.id === id)?.name ?? '')
  for (const c of tally.counters) for (const m of moments.get(c.id) ?? []) add(m.session, ownName(c.id), who(m.voice), 1, '', lines(m), 'transcript')
  for (const h of tally.happened) {
    const name = Object.hasOwn(KIND_NAMES, h.id) ? KIND_NAMES[h.id as HappenedRow] : ownName(h.id)
    for (const m of moments.get(h.id) ?? []) add(m.session, name, m.who!.join(' and '), 1, isGrade(m.result) ? GRADE_NAMES[m.result] : m.result, lines(m), 'AI')
  }
  return `\uFEFF${[COLUMNS, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}

/** One number of one hero in one session. */
export type HeroRow = {
  session: string
  hero: string
  what: 'Words said' | 'Damage dealt' | 'Damage taken' | 'Healing rolled' | 'Natural 20s' | 'Natural 1s'
  amount: number
  from: 'transcript' | 'Foundry'
}
