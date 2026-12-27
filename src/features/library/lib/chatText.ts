// A session as messages to paste into WhatsApp or Discord. The two read
// formatting marks differently and only Discord has headings; both show a list
// one level deep here, since WhatsApp has no lists inside lists.

import { LEFT_OUT, linesBehind, shownTurns, withGaps } from '@/features/pipeline'
import { quoteSets, quoteSetsWhole } from '@shared/engine/pipeline/mainQuotes'
import type { CondenseOutput, ExtrasOutput, Quote, QuoteTurn } from '@/features/pipeline'
import { splitTitle } from '@shared/lib/chronicleTitle'
import { withoutTags } from '@shared/engine/pipeline/wholeAnswer'
import { sessionName } from './summary'

export type ChatApp = 'whatsapp' | 'discord'

export interface ChatSession {
  campaign: string
  sessionNumber: number
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
}

interface Marks {
  bold: string
  strike: string
  title: (text: string) => string
  section: (text: string) => string
  /** The longest message it takes, in characters. */
  limit: number
}

const MARKS: Record<ChatApp, Marks> = {
  // WhatsApp publishes no limit; 65,536 is what others have measured.
  whatsapp: { bold: '*', strike: '~', title: (t) => `*${t}*`, section: (t) => `*${t}*`, limit: 65_000 },
  // 2,000 without Nitro, so anybody at the table can post it.
  discord: { bold: '**', strike: '~~', title: (t) => `## ${t}`, section: (t) => `### ${t}`, limit: 2_000 },
}

/** Words said, or a name: a mark in them would start formatting, and WhatsApp
 *  has no way to escape one. A file changed by hand can lack them. */
const plain = (text: string | null | undefined): string => String(text ?? '').replace(/[*_~`]+/g, '').replace(/\s+/g, ' ').trim()

/** One line of the chronicle's Markdown in the app's own marks. */
function inline(line: string, { bold, strike }: Marks): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, '$1 ($2)')
    .replace(/\\[*_~`]/g, '')
    .replace(/\\(?=[[\](){}#+\-.!>|])/g, '')
    .replace(/\*{3}(?=\S)(.+?)(?<=\S)\*{3}/g, '\u0001_$1_\u0001')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '\u0001$2\u0001')
    .replace(/(?<![\p{L}\p{N}])([*_])(?=\S)(.+?)(?<=\S)\1(?![\p{L}\p{N}])/gu, '_$2_')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, `${strike}$1${strike}`)
    .replaceAll('\u0001', bold)
}

function prose(markdown: string, marks: Marks): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) return ''
      const heading = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(line)
      if (heading) return heading[1] ? `\u0002${marks.bold}${plain(heading[1])}${marks.bold}` : ''
      return inline(line.replace(/^\s*[-*+]\s+/, '- '), marks).trim()
    })
    .join('\n')
    // A heading stays with what it is over, also when a message is split.
    .replace(/\u0002(.*)\n\s*\n/g, '$1\n')
    .replaceAll('\u0002', '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const story = (s: { narrative: string; bulletPoints: readonly string[] } | null | undefined, marks: Marks): string =>
  s ? prose([s.narrative, s.bulletPoints.map((b) => `- ${b}`).join('\n')].filter(Boolean).join('\n\n'), marks) : ''

const said = (turns: QuoteTurn[], { bold }: Marks): string[] =>
  withGaps(shownTurns(turns.map((turn) => ({ ...turn, speaker: plain(turn.speaker), line: plain(turn.line) }))), ({ who, words }) => `${bold}${who}:${bold} ${words}`, LEFT_OUT)

function quote(q: Quote, marks: Marks): string {
  const context = plain(q.context)
  const setting = context && `_${context}_`
  const lines = said(q.exchange?.length ? q.exchange.filter(Boolean) : [q], marks)
  return lines.length === 1 ? [...lines, setting].filter(Boolean).join(' ') : [setting, ...lines].filter(Boolean).join('\n')
}

const quotes = (list: readonly Quote[], marks: Marks): string => list.map((q) => quote(q, marks)).join('\n\n')

/** The main set, and each running joke under its name. */
function mainQuotes(extras: ExtrasOutput | null, marks: Marks): string {
  if (!extras?.quotes) return ''
  const { parts, jokes } = quoteSets(extras)
  const main = parts.map((p) => [p.name && `${marks.bold}${p.name}${marks.bold}`, quotes(p.quotes, marks)].filter(Boolean).join('\n'))
  const running = jokes.map((j) => `${marks.bold}Running joke: ${plain(j.name)}${marks.bold}\n${quotes(j.quotes, marks)}`)
  return [...main, ...running].filter(Boolean).join('\n\n')
}

/** Every quote whole, where the main set leaves something out: of what the user
 *  has chosen, if they have. */
function everyQuote(extras: ExtrasOutput | null, marks: Marks): string {
  const all = (extras?.chosen ? quoteSetsWhole(extras).main : extras?.quotes) ?? []
  return all.some((q) => (q.more && !extras?.chosen) || q.short) ? quotes(all, marks) : ''
}

const moment = (extras: ExtrasOutput | null, entry: string, marks: Marks): string =>
  [plain(entry), ...said(linesBehind(extras, entry), marks)].join('\n')

const moments = (extras: ExtrasOutput | null, entries: readonly string[] | undefined, marks: Marks): string =>
  (entries ?? []).map((entry) => `- ${moment(extras, entry, marks)}`).join('\n\n')

/** One quote, or one jest or gore entry, to paste by itself. */
export const chatQuote = (q: Quote, app: ChatApp): string => quote(q, MARKS[app])
export const chatMoment = (extras: ExtrasOutput | null, entry: string, app: ChatApp): string => moment(extras, entry, MARKS[app])

/** What can be sent, in the order it is offered and pasted. */
const PARTS = [
  ['quickRecap', 'Quick recap', (s, m) => story(s.condensed?.quickRecap, m)],
  ['short', 'One page', (s, m) => story(s.condensed, m)],
  ['quotes', 'Quotes', (s, m) => mainQuotes(s.extras, m)],
  ['everyQuote', 'Every quote', (s, m) => everyQuote(s.extras, m)],
  ['jests', 'Jests', (s, m) => moments(s.extras, s.extras?.jests, m)],
  ['gore', 'Gore', (s, m) => moments(s.extras, s.extras?.gore, m)],
  ['chronicle', 'Full chronicle', (s, m) => prose(splitTitle(withoutTags(s.chronicle)).body, m)],
] as const satisfies ReadonlyArray<readonly [string, string, (session: ChatSession, marks: Marks) => string]>

export type ChatPart = (typeof PARTS)[number][0]

/** The parts this session has. */
export const chatParts = (session: ChatSession): Array<{ id: ChatPart; label: string }> =>
  PARTS.filter(([, , write]) => write(session, MARKS.whatsapp)).map(([id, label]) => ({ id, label }))

/** The messages to paste, one after the other. */
export function chatMessages(session: ChatSession, picked: readonly ChatPart[], app: ChatApp): string[] {
  const marks = MARKS[app]
  // Every quote has the main set in it.
  const wanted = PARTS.filter(([id]) => picked.includes(id) && !(id === 'quotes' && picked.includes('everyQuote')))
  const sections = wanted.flatMap(([id, label, write]) => {
    const text = write(session, marks)
    return text ? [`${marks.section(id === 'everyQuote' ? 'Quotes' : label)}\n${text}`] : []
  })
  if (sections.length === 0) return []
  const name = [sessionName(session), splitTitle(session.chronicle).title].filter(Boolean).join(': ')
  return split([marks.title(plain(name)), ...sections].join('\n\n'), marks)
}

/** Where a message may end, best first: a paragraph, a line, a sentence, a word. */
const ENDS = [/\n\n/g, /\n/g, /(?<=[.!?…]["”’')*_]*)\s/g, /\s/g]

function split(text: string, { limit, bold }: Marks): string[] {
  const messages: string[] = []
  let rest = text
  while (rest.length > limit) {
    const at = cut(rest, limit, bold)
    messages.push(rest.slice(0, at).trim())
    rest = rest.slice(at).trim()
  }
  return [...messages, rest]
}

function cut(text: string, limit: number, bold: string): number {
  const reach = text.slice(0, limit + 1)
  /** Bold or italics open here would show their marks in both messages. */
  const closed = (at: number) => [bold, '_'].every((mark) => reach.slice(0, at).split(mark).length % 2 === 1)
  const ends = ENDS.map((end) =>
    [...reach.matchAll(end)]
      .map((m) => m.index)
      // Not a scrap of a message just because a paragraph ends there.
      .filter((at) => at >= limit / 4)
      .reverse(),
  )
  for (const list of ends) {
    const at = list.find(closed)
    if (at !== undefined) return at
  }
  const anywhere = ends.flat()[0]
  if (anywhere !== undefined) return anywhere
  // One endless word: never through the middle of an emoji.
  return /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit
}
