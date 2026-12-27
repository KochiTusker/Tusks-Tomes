// The session ledger and the listener's questions (pipeline goal G5).
//
// The audit lists a few questions a listener new to the campaign would ask
// about each part of the session ("Who is NPC-Ferryman?", "Why are they at the
// ferry?"), at no extra call. Before each chronicle part is written, code
// answers them from bounded sources, cheapest first: the ledger itself, the
// part's own transcript, the chronicle part before it, a search of the
// session's earlier transcript, then the lore cards. What it finds goes into
// the ledger, so nothing is looked up twice in one session; what it cannot
// find is sent with "use only what this part shows", so the writer does not invent it.
//
// The ledger's answers are append-only and capped (LEDGER_MAX_CHARS); beside
// them ride the writer's two latest two-line "where we are" notes (asked for
// after the prose, removed before the chronicle is kept), so a long session
// never stops being told where it is. Every line is checked before it is added: one that
// carries a name which sounds like a lore name but is not one (a misheard
// name grounding left behind) is dropped, so an error is not carried forward.
//
// Pure TypeScript with no browser dependency: the name check and the lore
// cards are passed in, so the ledger moves to the server with the run.

import { cardsNamedIn, type LoreCard, type LoreCardMap } from './loreCards.js'
import { SEED_MAX_CHARS } from './savedLedgers.js'

/** One listener's question, as the audit raised it. */
export type ListenerQuestion = {
  question: string
  /** The name or phrase it is about, copied from the transcript. */
  about: string
  /** Where in the session it was raised, 0 (start) to 1 (end): the start of
   *  the audit part that asked it. Absent = the start. */
  at?: number
}

/** What a run keeps between its audit and its chronicle when the ledger is
 *  on (in its state, so a paused run resumes the same way). Its presence is
 *  what turns the ledger and scene-break cuts on for the chronicle. */
export type SessionLedgerState = {
  listenerQuestions: ListenerQuestion[]
}

/** Where a question's answer was found, in the order the sources are tried. */
export type LedgerSource = 'ledger' | 'chunk' | 'previous' | 'session' | 'cards' | 'unanswered'

/** About 1,500 tokens: the ledger stops growing here rather than crowd the prompt. */
export const LEDGER_MAX_CHARS = 6_000
/** The most questions answered for one part, and for one run. */
export const MAX_LISTENER_PER_CHUNK = 5
export const MAX_LISTENER_PER_RUN = 60
/** The most a single quoted line may take in the ledger. */
const SNIPPET_MAX_CHARS = 240

/** The line the writer puts before its note. Rare enough never to occur in prose. */
export const WHERE_WE_ARE_MARKER = '@@WHERE WE ARE@@'

export type LedgerStats = {
  /** Questions the audit raised (after the run cap). */
  asked: number
  /** Answered (or left vague) per source. */
  bySource: Record<LedgerSource, number>
  /** Questions about a name no part of the chronicle contains, or past a part's cap. */
  skipped: number
  /** Lines left out because they carried a name that sounds misheard. */
  unsafeDropped: number
  /** Answer lines left out because the ledger was full. */
  overflowDropped: number
  /** "Where we are" notes the writer gave. */
  notes: number
  ledgerChars: number
  /** Lines carried from the session before (G7), and those left out
   *  (a misheard name, or past the carried lines' share). */
  seeded: number
  seedDropped: number
}

/** The audit's listener items from its JSON reply; anything else is ignored.
 *  `at` is where the audit part that raised them starts (0 to 1). */
export function parseListenerQuestions(items: unknown[], at?: number): ListenerQuestion[] {
  const out: ListenerQuestion[] = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec.listener !== 'string' || !rec.listener.trim()) continue
    const about = typeof rec.about === 'string' ? rec.about.trim().slice(0, 80) : ''
    out.push({ question: rec.listener.trim().slice(0, 300), about, ...(at !== undefined ? { at } : {}) })
  }
  return out
}

/** Listener questions from every audit part, deduplicated and capped for the run. */
export function mergeListenerQuestions(lists: readonly ListenerQuestion[][]): ListenerQuestion[] {
  const seen = new Set<string>()
  const out: ListenerQuestion[] = []
  for (const q of lists.flat()) {
    const key = `${q.about.toLowerCase()}|${q.question.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(q)
    if (out.length >= MAX_LISTENER_PER_RUN) break
  }
  return out
}

/** Markup a model may wrap the marker or the note in: "**", "##", ":", "-". */
const MARKUP_RE = /^[\s*#_:>\-—–]+|[\s*#_]+$/g
/** Past this much text after the last marker, the writer went on writing
 *  prose after its note: only the note's first two lines are the note. */
const NOTE_TAIL_MAX = 600

/** The writer's reply split into the prose to keep and its "where we are"
 *  note. The note is what follows the last marker (its first two lines);
 *  every marker line is taken out of the prose, with any markup around it. */
export function splitWhereWeAre(reply: string): { prose: string; note: string } {
  const at = reply.lastIndexOf(WHERE_WE_ARE_MARKER)
  if (at < 0) return { prose: reply, note: '' }
  const tailLines = reply
    .slice(at + WHERE_WE_ARE_MARKER.length)
    .split(/\r?\n/)
    .map((l) => l.replace(MARKUP_RE, '').trim())
  const noteLines = tailLines.filter(Boolean).slice(0, 2)
  const note = noteLines.join(' ').slice(0, 300)
  // Prose the writer carried on with after a long note is kept.
  let rest = ''
  if (reply.length - at > NOTE_TAIL_MAX) {
    let seen = 0
    const lines = reply.slice(at + WHERE_WE_ARE_MARKER.length).split(/\r?\n/)
    const from = lines.findIndex((l) => l.replace(MARKUP_RE, '').trim() && ++seen > 2)
    rest = from >= 0 ? lines.slice(from).join('\n').trim() : ''
  }
  const head = reply
    .slice(0, at)
    .split(/\r?\n/)
    .map((l) => (l.includes(WHERE_WE_ARE_MARKER) ? '' : l))
  // The marker's own line, up to the marker, is kept only if it holds words.
  const lastLine = head.pop() ?? ''
  if (lastLine.replace(MARKUP_RE, '').trim()) head.push(lastLine)
  const prose = [head.join('\n').trimEnd(), rest].filter(Boolean).join('\n\n')
  return { prose, note }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function mentionRe(term: string): RegExp {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRe(term)}(?![\\p{L}\\p{N}])`, 'iu')
}

/** What a question is about: its `about`, else its first capitalised name past the first word. */
function subjectOf(q: ListenerQuestion): string {
  if (q.about) return q.about
  const m = q.question.slice(1).match(/\b[A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’-]+){0,2}/u)
  return m ? m[0] : ''
}

/** The sentences or lines of `text`, trimmed. */
function sentences(text: string): string[] {
  return text
    .split(/\r?\n|(?<=[.!?])\s+(?=[A-Z"“'(\[])/)
    .map((s) => s.trim())
    .filter(Boolean)
}

const clip = (s: string) => (s.length > SNIPPET_MAX_CHARS ? `${s.slice(0, SNIPPET_MAX_CHARS - 1)}…` : s)

/** A sentence that says what `term` is: "Ferryman, the boatman", "Ferryman is a
 *  priest", "the boatman, Ferryman, waves". */
function definingSentence(text: string, term: string): string | null {
  const t = escapeRe(term)
  const re = new RegExp(`${t}(?:,\\s+(?:the|a|an|who|whose)\\b|\\s+(?:is|was|were|are|called|named|known as)\\b)|\\w,\\s+${t},`, 'iu')
  return sentences(text).find((s) => re.test(s)) ?? null
}

export type SessionLedgerArgs = {
  /** The chronicle's parts, in order (grounded transcript). */
  chunks: readonly string[]
  questions: readonly ListenerQuestion[]
  /** The lore cards, when there are any: the last source tried. */
  cards?: LoreCardMap | null
  /** True for a line that must not be carried forward (a misheard name). */
  isUnsafe?: (line: string) => boolean
  /** A resumed run starts here: questions about earlier parts are not asked. */
  startChunkIndex?: number
  /** Lines carried from the session before ("Carry the ledger to the next
   *  session", G7, shared/contracts/savedLedgers.ts), already labelled. They
   *  open the ledger, are checked like any other line, take at most
   *  SEED_MAX_CHARS, and are never saved again by this run. */
  seed?: readonly string[]
}

export type SessionLedger = {
  /** The block sent with part `index`, given the prose written for the part
   *  before it. Answers that part's questions first; asking twice for the
   *  same part returns the same block. */
  blockFor(index: number, previousProse: string): string
  /** The writer's reply for part `index`: the note goes into the ledger and
   *  the prose to keep is returned. */
  recordReply(index: number, reply: string): string
  stats(): LedgerStats
  /** The ledger's lines, for logs and tests. */
  lines(): readonly string[]
  /** What this run settled, to save for the next session: its own answers
   *  and its latest two notes, without the lines it was seeded with. */
  carryLines(): string[]
}

export function createSessionLedger(args: SessionLedgerArgs): SessionLedger {
  const { chunks } = args
  const start = args.startChunkIndex ?? 0
  const isUnsafe = args.isUnsafe ?? (() => false)
  const ledger: string[] = []
  let chars = 0
  // The latest "where we are" notes, kept apart from the answers so the
  // ledger never freezes on an old one: only the last two are sent.
  const notes: string[] = []
  const stats: LedgerStats = {
    asked: 0,
    bySource: { ledger: 0, chunk: 0, previous: 0, session: 0, cards: 0, unanswered: 0 },
    skipped: 0,
    unsafeDropped: 0,
    overflowDropped: 0,
    notes: 0,
    ledgerChars: 0,
    seeded: 0,
    seedDropped: 0,
  }
  const blocks = new Map<number, string>()

  // Each question belongs to the first part, from where it was raised on,
  // that names what it is about. A name met earlier in the session is then
  // found there by the session search.
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const partAt = (fraction: number): number => {
    let reach = 0
    for (let i = 0; i < chunks.length; i++) {
      reach += chunks[i].length
      if (reach > fraction * total) return i
    }
    return Math.max(0, chunks.length - 1)
  }
  const byChunk = new Map<number, ListenerQuestion[]>()
  for (const q of args.questions.slice(0, MAX_LISTENER_PER_RUN)) {
    stats.asked += 1
    const subject = subjectOf(q)
    const re = subject ? mentionRe(subject) : null
    const from = partAt(Math.min(1, Math.max(0, q.at ?? 0)))
    const later = re ? chunks.findIndex((c, i) => i >= from && re.test(c)) : -1
    const at = re && later < 0 ? chunks.findIndex((c) => re.test(c)) : later
    if (at < start) {
      stats.skipped += 1
      continue
    }
    const list = byChunk.get(at) ?? []
    if (list.length >= MAX_LISTENER_PER_CHUNK) {
      stats.skipped += 1
      continue
    }
    list.push(q)
    byChunk.set(at, list)
  }

  /** Adds an answer line; false when it was left out (misheard name, full). */
  const add = (line: string): boolean => {
    if (isUnsafe(line)) {
      stats.unsafeDropped += 1
      return false
    }
    const entry = `- ${line}`
    if (chars + entry.length + 1 > LEDGER_MAX_CHARS) {
      stats.overflowDropped += 1
      return false
    }
    ledger.push(entry)
    chars += entry.length + 1
    stats.ledgerChars = chars
    return true
  }

  // The session before's lines open the ledger, within their own share.
  let seedChars = 0
  for (const line of args.seed ?? []) {
    const size = line.length + 3
    if (seedChars + size > SEED_MAX_CHARS || isUnsafe(line)) {
      stats.seedDropped += 1
      continue
    }
    ledger.push(`- ${line}`)
    seedChars += size
    chars += size
    stats.seeded += 1
  }
  stats.ledgerChars = chars
  const seededCount = ledger.length

  const cardFor = (subject: string): LoreCard | null => {
    if (!args.cards) return null
    const lower = subject.toLowerCase()
    // Somebody's real name before another's nickname for the same word.
    const calls = (names: readonly string[] | undefined) => !!names?.some((n) => n.toLowerCase() === lower)
    const { cards } = args.cards
    return (
      cards.find((c) => c.name.toLowerCase() === lower) ??
      cards.find((c) => calls(c.aliases)) ??
      cards.find((c) => calls(c.nicknames)) ??
      cardsNamedIn(subject, args.cards)[0] ??
      null
    )
  }

  /** Answer one question; returns the "not known" line when nothing answers it. */
  const answer = (q: ListenerQuestion, index: number, previousProse: string): string | null => {
    const subject = subjectOf(q)
    const re = mentionRe(subject)
    const take = (source: LedgerSource) => {
      stats.bySource[source] += 1
    }
    if ([...ledger, ...notes.slice(-2)].some((l) => re.test(l))) return take('ledger'), null
    if (definingSentence(chunks[index], subject)) return take('chunk'), null
    // Each source below counts only if its line is kept; a line left out
    // (a misheard name, a full ledger) falls through to the next source.
    const prev = previousProse ? sentences(previousProse).find((s) => re.test(s)) : undefined
    if (prev && add(`${subject}: ${clip(prev)}`)) return take('previous'), null
    let line: string | undefined
    for (let i = 0; i < index && !line; i++) line = chunks[i].split(/\r?\n/).find((l) => re.test(l))
    if (line && add(`${subject} first came up earlier in the session: "${clip(line.trim())}"`)) return take('session'), null
    const card = cardFor(subject)
    if (card && (card.line || card.classLine) && add(`${card.name}: ${clip([card.classLine, card.line].filter(Boolean).join('. '))}`)) {
      return take('cards'), null
    }
    take('unanswered')
    return `- ${q.question} Nothing earlier in the session or in the lore answers this: use only what this part itself shows, and invent nothing beyond it.`
  }

  return {
    blockFor(index, previousProse) {
      const cached = blocks.get(index)
      if (cached !== undefined) return cached
      const unknown = (byChunk.get(index) ?? []).map((q) => answer(q, index, previousProse)).filter((l): l is string => !!l)
      const lines = [...ledger, ...notes.slice(-2)]
      const empty = index === start && start === 0 ? '(nothing yet: this is where the session starts)' : '(nothing recorded yet in this run)'
      const ledgerText = lines.length ? lines.join('\n') : empty
      const questions = unknown.length
        ? `\n\n# LISTENER'S QUESTIONS NOBODY HAS ANSWERED\n${unknown.join('\n')}`
        : ''
      const block =
        `# SESSION LEDGER (settled earlier in this session: build on it, do not re-explain it)\n${ledgerText}${questions}\n\n` +
        `# WHERE WE ARE NOTE\n` +
        `After the prose, write a line holding only ${WHERE_WE_ARE_MARKER}, then two short lines: where the ` +
        `party is now, and what is happening or still unresolved. Use only names the transcript or the lore gives. ` +
        `This note is removed before the chronicle is kept.`
      blocks.set(index, block)
      return block
    },
    recordReply(index, reply) {
      const { prose, note } = splitWhereWeAre(reply)
      const line = note ? `- Part ${index + 1}, where we are: ${note}` : ''
      if (line && !isUnsafe(line)) {
        stats.notes += 1
        notes.push(line)
      } else if (line) stats.unsafeDropped += 1
      return prose
    },
    stats: () => ({ ...stats, bySource: { ...stats.bySource } }),
    lines: () => [...ledger, ...notes.slice(-2)],
    carryLines: () => [...ledger.slice(seededCount), ...notes.slice(-2)].map((l) => l.replace(/^- /, '')),
  }
}
