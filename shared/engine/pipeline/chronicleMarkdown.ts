// A finished session as Markdown: the text file kept beside every chronicle,
// written by the server when a run of its own ends and by a page when it changes
// one, and every copy the user saves or sends on.

import { quoteSets } from './mainQuotes.js'
import { linesBehind } from './momentLines.js'
import { LEFT_OUT, shownQuote, shownTurns, withGaps, type ShownLine } from './quotes.js'
import type { CondenseOutput, ExtrasOutput, Quote } from './types.js'

export type MarkdownArgs = {
  campaign: string
  sessionNumber: number
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
}

/** On one line: a line break in a bullet puts the rest outside it. */
const oneLine = (text: string): string => text.replace(/\s*\n\s*/g, ' ')

/** A story with any typed bullets as a real list. */
const story = (text: string): string => text.trim().replace(/^([ \t]*)[•●◦▪‣](?![•●◦▪‣])[^\S\n]*/gm, '$1- ')

/** An entry as one list item, without a bullet it already came with. Points of
 *  its own are nested under it. */
const item = (text: string): string => {
  const [entry, ...points] = story(text).replace(/^(?:[*-]\s+)+/, '').split(/\s*\n\s*[*-]\s+/)
  return [`- ${oneLine(entry)}`, ...points.map((point) => `  - ${oneLine(point)}`)].join('\n')
}

/** One quote as markdown list lines. A single-line quote is one bullet; an
 *  exchange is a participant bullet with the turns nested beneath it, so the
 *  back-and-forth reads in order instead of collapsing to one run-on line. */
export function quoteMarkdown(q: Quote): string[] {
  const lines = shownQuote(q)
  if (lines.length === 1) {
    const suffix = q.context ? ` — _${oneLine(q.context)}_` : ''
    return [`- ${lineMarkdown(lines[0])}${suffix}`]
  }
  const head = q.context ? `- **${q.speaker}** — _${oneLine(q.context)}_` : `- **${q.speaker}**`
  return [head, ...linesMarkdown(lines)]
}

/** One jest or gore entry as markdown list lines, with what was said beneath it. */
export const momentMarkdown = (extras: ExtrasOutput | null, entry: string): string[] => [
  item(entry),
  ...linesMarkdown(shownTurns(linesBehind(extras, entry))),
]

/** The lines of an exchange, nested under the bullet they belong to. */
function linesMarkdown(lines: ShownLine[]): string[] {
  return withGaps(lines, (l) => `  - ${lineMarkdown(l)}`, `  - ${LEFT_OUT}`)
}

function lineMarkdown({ who, words }: ShownLine): string {
  return `**${who}:** ${oneLine(words)}`
}

export type MarkdownLayout = {
  /** As a note: its own name is its title, and the quotes the main set leaves out
   *  are folded. A short one leaves out the full chronicle, and the short version
   *  is the chronicle. */
  note?: 'full' | 'short'
}

/** Build a markdown export of a completed chronicle. Tolerates partial
 *  state — empty/missing sections are omitted or filled with placeholders.
 *  The original (pre-extraction) renderer lived in ChronicleView.tsx. */
export function buildMarkdown(args: MarkdownArgs, { note }: MarkdownLayout = {}): string {
  const { campaign, sessionNumber, chronicle, extras, condensed } = args
  const lines: string[] = []
  if (!note) lines.push(`# ${campaign || 'Campaign'} — Session ${sessionNumber}`)
  if (note !== 'short') lines.push('', '## Chronicle', '', story(chronicle) || '_(empty)_')
  if (condensed) {
    if (condensed.narrative.trim()) {
      lines.push(note === 'short' ? '\n## Chronicle' : '\n## Condensed Chronicle')
      lines.push('')
      lines.push(story(condensed.narrative))
    }
    if (condensed.bulletPoints.length) {
      lines.push(note ? '\n## Key Events' : '\n## Catch-up Recap')
      condensed.bulletPoints.forEach((b) => lines.push(item(b)))
    }
    if (condensed.quickRecap) {
      lines.push('\n## Quick Recap')
      lines.push('')
      if (condensed.quickRecap.narrative) lines.push(story(condensed.quickRecap.narrative), '')
      condensed.quickRecap.bulletPoints.forEach((b) => lines.push(item(b)))
    }
  }
  if (extras) {
    if (extras.jests.length) {
      lines.push('\n## Jests')
      extras.jests.forEach((j) => lines.push(...momentMarkdown(extras, j)))
    }
    if (extras.gore.length) {
      lines.push('\n## Gore')
      extras.gore.forEach((g) => lines.push(...momentMarkdown(extras, g)))
    }
    const { main, parts, jokes, more } = quoteSets(extras)
    const running = jokes.flatMap(({ name, quotes }) => [`\n#### ${oneLine(name)}`, ...quotes.flatMap(quoteMarkdown)])
    if (running.length) running.unshift('\n### Running jokes')
    const first = parts.flatMap(({ name, quotes }) => [...(name ? [`\n### ${name}`] : []), ...quotes.flatMap(quoteMarkdown)])
    if (main.length + jokes.length + more.length) lines.push('\n## Quotes', ...first, ...running)
    // Obsidian shows a callout with a minus folded; elsewhere it is a quote block.
    if (more.length && note) lines.push('', `> [!quote]- More from this session (${more.length})`, ...more.flatMap(quoteMarkdown).map((l) => `> ${l}`))
    else if (more.length) lines.push(`\n### More from this session`, ...more.flatMap(quoteMarkdown))
  }
  return lines.join('\n')
}
