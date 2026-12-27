// Render a chronicle (full or condensed) plus the Gallery of Jests / Gore
// / Quotes as a .docx Buffer, using the `docx` npm package.
//
// Both save modes carry the same extras — the user's request was
// explicit on that: "Both versions have the Gallery of Jests and Gore
// and the funny quotes." The difference is the body:
//   - mode='full'      → the full Phase 3 chronicle, followed by the
//                        condensed chronicle + catch-up recap when those
//                        exist. "Full" means everything that was
//                        generated: Chronicle, Condensed, Recap, Jests,
//                        Gore, Quotes.
//   - mode='condensed' → only the condensed narrative + recap (plus the
//                        same extras), for a leaner hand-out.

import { withoutTags } from '../../../../shared/engine/pipeline/wholeAnswer.js'
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx'
import type { LineHow } from '../../../../shared/contracts/lineHow.js'
import { quoteSets } from '../../../../shared/engine/pipeline/mainQuotes.js'
import { linesBehind } from '../../../../shared/engine/pipeline/momentLines.js'
import { LEFT_OUT, shownQuote, shownTurns, withGaps, type ShownLine } from '../../../../shared/engine/pipeline/quotes.js'

// Mirrors shared/engine/pipeline/types.ts `Quote` — the server does not import from the client
// tree. `exchange` carries a multi-speaker back-and-forth; when it is set,
// `speaker` is the participant list and `line` a flattened fallback.
export type QuoteTurn = {
  speaker: string
  line: string
  how?: LineHow
}

export type Quote = {
  speaker: string
  line: string
  kind?: 'funny' | 'stupid' | 'dark'
  how?: LineHow
  exchange?: QuoteTurn[]
  context?: string
}

export type ExtrasOutput = {
  jests: string[]
  gore: string[]
  quotes: Quote[]
  /** The lines spoken behind a jest or gore entry, by the entry's text. */
  exchanges?: Record<string, QuoteTurn[]>
}

export type CondenseOutput = {
  narrative: string
  bulletPoints: string[]
  quickRecap?: { narrative: string; bulletPoints: string[] }
}

export type ChronicleDocxArgs = {
  campaign: string
  sessionNumber: number
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
  /** 'full' uses the long Phase 3 chronicle; 'condensed' uses Phase 6. */
  mode: 'full' | 'condensed'
  /** The day it says it was saved, YYYY-MM-DD. Today when absent. */
  savedOn?: string
}

function heading(text: string, level: (typeof HeadingLevel)[keyof typeof HeadingLevel]): Paragraph {
  return new Paragraph({
    heading: level,
    spacing: { before: 240, after: 120 },
    children: runs(text),
  })
}

type Style = { bold?: boolean; italics?: boolean; color?: string }

/** Bold or italics as the AI writes them, either inside the other. The stars
 *  of a blanked-out word ("s***") or a sum ("2*3") are neither. */
const STARS = String.raw`(?<![\p{L}\p{N}_*])(\*{1,3})(?=[^\s*])((?:[^*\n]|(?<!\*)\*{1,2}[^\s*][^*\n]*\*{1,2}(?!\*))*?[^\s*]|\*{1,2}[^\s*][^*\n]*\*{1,2}[^*\n]*)\1(?![\p{L}\p{N}_*])`
const UNDERLINES = String.raw`(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])`
const EMPHASIS_RE = new RegExp(`${STARS}|${UNDERLINES}`, 'gu')

function runs(text: string, style: Style = {}): TextRun[] {
  const out: TextRun[] = []
  const plain = (part: string) =>
    part.split('\n').forEach((line, i) => out.push(new TextRun({ ...style, text: line, ...(i > 0 && { break: 1 }) })))
  let at = 0
  for (const m of text.matchAll(EMPHASIS_RE)) {
    if (m.index > at) plain(text.slice(at, m.index))
    const marks = m[1]?.length ?? 1
    out.push(...runs(m[2] ?? m[3], { ...style, bold: style.bold || marks > 1, italics: style.italics || marks !== 2 }))
    at = m.index + m[0].length
  }
  if (at < text.length || out.length === 0) plain(text.slice(at))
  return out
}

const HEADING_RE = /^#{1,6}\s+(.+?)\s*#*$/
/** A bullet, but not the "* * *" of a scene break. */
const BULLET_RE = /^(\s*)[-*•]\s+(?![-*\s]+$)(.+)$/

const NUMBERED_RE = /^\s*\d{1,3}[.)]\s/

/** Prose as Word paragraphs, one per blank-line break, so the chronicle's own
 *  rhythm survives; a numbered line starts its own. A heading or a bullet in it becomes a real one. */
function body(text: string): Paragraph[] {
  const out: Paragraph[] = []
  let lines: string[] = []
  const endParagraph = () => {
    const paragraph = lines.join('\n').trim()
    lines = []
    if (paragraph) out.push(new Paragraph({ spacing: { after: 160 }, children: runs(paragraph) }))
  }
  for (const line of withoutTags(text).replace(/\r\n/g, '\n').split('\n')) {
    const title = HEADING_RE.exec(line)
    const item = BULLET_RE.exec(line)
    if (title || item || !line.trim() || NUMBERED_RE.test(line)) endParagraph()
    if (title) out.push(heading(title[1], HeadingLevel.HEADING_2))
    else if (item) out.push(bullet(item[2], item[1].length >= 2 ? 1 : 0))
    else if (line.trim()) lines.push(line)
  }
  endParagraph()
  return out
}

function bullet(text: string, indent = 0): Paragraph {
  return new Paragraph({
    bullet: { level: indent },
    spacing: { after: 80 },
    children: runs(text),
  })
}

function lineParagraph({ who, words }: ShownLine, level: number): Paragraph {
  return new Paragraph({
    bullet: { level },
    spacing: { after: 80 },
    children: [
      new TextRun({ text: `${who}: `, bold: true }),
      ...runs(words, { italics: true }),
    ],
  })
}

/** A single-line quote is one bullet. An exchange gets a participant header
 *  with each turn indented beneath it, so the back-and-forth reads in order
 *  on the page rather than as one run-on line. */
function quoteParagraphs(q: Quote): Paragraph[] {
  const lines = shownQuote(q)
  if (lines.length === 1) {
    const paras = [lineParagraph(lines[0], 0)]
    if (q.context) paras.push(contextParagraph(q.context, 1))
    return paras
  }
  const head = new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 80 },
    children: [new TextRun({ text: q.speaker, bold: true })],
  })
  const paras = [head]
  if (q.context) paras.push(contextParagraph(q.context, 1))
  paras.push(...withGaps(lines, (l) => lineParagraph(l, 1), bullet(LEFT_OUT, 1)))
  return paras
}

/** A jest or gore entry, with the lines behind it indented beneath. */
function entryParagraphs(entry: string, extras: ExtrasOutput): Paragraph[] {
  return [bullet(entry), ...shownTurns(linesBehind(extras, entry)).map((l) => lineParagraph(l, 1))]
}

function contextParagraph(context: string, level: number): Paragraph {
  return new Paragraph({
    bullet: { level },
    spacing: { after: 80 },
    children: runs(context, { italics: true, color: '6B6B6B' }),
  })
}

export async function renderChronicleDocx(args: ChronicleDocxArgs): Promise<Buffer> {
  const { campaign, sessionNumber, chronicle, extras, condensed, mode, savedOn = new Date().toISOString().slice(0, 10) } = args

  const children: Paragraph[] = []

  // Title block — campaign / session / mode / date.
  children.push(
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 60 },
      children: [
        new TextRun({
          text: `${campaign || 'Campaign'} — Session ${sessionNumber}`,
        }),
      ],
    })
  )
  children.push(
    new Paragraph({
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: `${mode === 'condensed' ? 'Condensed chronicle' : 'Full chronicle'} · saved ${savedOn}`,
          italics: true,
          color: '6B6B6B',
        }),
      ],
    })
  )

  // Body — full chronicle prose OR condensed narrative + bullet recap.
  if (mode === 'condensed' && condensed) {
    if (condensed.narrative.trim()) {
      children.push(heading('Condensed Chronicle', HeadingLevel.HEADING_1))
      children.push(...body(condensed.narrative))
    }
    if (condensed.bulletPoints.length) {
      children.push(heading('Catch-up Recap', HeadingLevel.HEADING_1))
      for (const point of condensed.bulletPoints) {
        children.push(bullet(point))
      }
    }
    if (!condensed.narrative.trim() && !condensed.bulletPoints.length) {
      // Condensed mode requested but no condensed output — fall back to
      // the full chronicle so we never write a contentless file.
      children.push(heading('Chronicle', HeadingLevel.HEADING_1))
      children.push(...body(chronicle || '(empty)'))
    }
  } else {
    children.push(heading('Chronicle', HeadingLevel.HEADING_1))
    children.push(...body(chronicle || '(empty)'))
    // "Full" carries the condensed forms too when they were generated, so a
    // single full export is the complete record (Chronicle + Condensed +
    // Recap + extras) rather than forcing a second condensed-only download.
    if (condensed?.narrative.trim()) {
      children.push(heading('Condensed Chronicle', HeadingLevel.HEADING_1))
      children.push(...body(condensed.narrative))
    }
    if (condensed?.bulletPoints.length) {
      children.push(heading('Catch-up Recap', HeadingLevel.HEADING_1))
      for (const point of condensed.bulletPoints) {
        children.push(bullet(point))
      }
    }
  }

  if (condensed?.quickRecap) {
    children.push(heading('Quick Recap', HeadingLevel.HEADING_1))
    children.push(...body(condensed.quickRecap.narrative))
    for (const point of condensed.quickRecap.bulletPoints) children.push(bullet(point))
  }

  // Extras — same in both modes per the spec.
  if (extras) {
    if (extras.jests.length) {
      children.push(heading('Gallery of Jests', HeadingLevel.HEADING_1))
      for (const j of extras.jests) children.push(...entryParagraphs(j, extras))
    }
    if (extras.gore.length) {
      children.push(heading('Gallery of Gore', HeadingLevel.HEADING_1))
      for (const g of extras.gore) children.push(...entryParagraphs(g, extras))
    }
    const { main, parts, jokes, more } = quoteSets(extras)
    if (main.length + jokes.length + more.length) {
      children.push(heading('Memorable Quotes', HeadingLevel.HEADING_1))
      for (const { name, quotes } of parts) {
        if (name) children.push(heading(name, HeadingLevel.HEADING_2))
        for (const q of quotes) children.push(...quoteParagraphs(q))
      }
      if (jokes.length) children.push(heading('Running jokes', HeadingLevel.HEADING_2))
      for (const { name, quotes } of jokes) {
        children.push(heading(name, HeadingLevel.HEADING_3))
        for (const q of quotes) children.push(...quoteParagraphs(q))
      }
      // The leaner file is for handing out: the main set alone.
      if (more.length && mode === 'full') {
        children.push(heading('More from this session', HeadingLevel.HEADING_2))
        for (const q of more) children.push(...quoteParagraphs(q))
      }
    }
  }

  const doc = new Document({
    creator: 'Tusk\'s Tomes',
    title: `${campaign || 'Campaign'} — Session ${sessionNumber}`,
    description: mode === 'condensed' ? 'Condensed session chronicle' : 'Full session chronicle',
    sections: [{ children }],
  })

  // docx@9: Packer.toBuffer returns a Promise<Buffer>.
  return Packer.toBuffer(doc)
}
