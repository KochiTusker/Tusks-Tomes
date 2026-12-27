// "Check questions against the whole session": the audit reads the session a
// part at a time, so its draft questions repeat each other and ask what
// another part answers. With the setting on, every part also leaves a scene
// note, and one last request reads all the notes and drafts together with what
// the rest of the session says about each, and settles, joins or words them.
//
// The reply is never trusted to drop a question by itself: a draft it does not
// account for is still asked, and one it calls settled is asked unless it quotes
// a line of the session it was shown for that draft; the DM is shown that line
// and can put the answer right. A request that fails leaves the
// drafts exactly as they were.

import { runLog } from '../platform/runContext.js'
import { singleRequest, type SingleRequestRoute } from './chunkedGenerate.js'
import { tryParseJson } from './jsonExtract.js'
import { questionCheckPrompt } from './prompts.js'
import { characterIn } from '../../speakers/label.js'
import { toAsk, type DMQuestion } from './types.js'

/** A question as one part of the audit raised it. */
export type DraftQuestion = DMQuestion & {
  /** The audit part that raised it, from 0. */
  part: number
  /** The name or thing it is about, copied from the transcript. */
  about?: string
}

/** A draft as the DM is asked it. */
export const asDrafted = ({ part: _part, about: _about, ...question }: DraftQuestion): DMQuestion => question

type Line = { part: number; text: string }

/** Places shown for one draft, and for all of them together. */
const PLACES_EACH = 5
const PLACES_IN_ALL = 100
/** Lines shown before and after each place: answers follow the question. */
const BEFORE = 1
const AFTER = 3
const LONGEST_LINE = 400
/** A quoted line of fewer words than this says too little to settle anything. */
const FEWEST_WORDS = 3

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
/** The words said, without who said them. */
const plain = (line: string) => line.replace(/^\s*(\(part \d+\))?\s*(\[[^\]]*\]|\([^)]*\))?/i, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()

/** `[Character (Player)] words` as `[Character] words`: the reply is shown on
 *  screen, and the DM knows the scene by its characters. */
const withCharacter = (line: string) => line.replace(/^(\[[\d:.,\s]+\]\s*)?\[([^\]]+)\]/, (_, time: string | undefined, tag: string) => `${time ?? ''}[${characterIn(tag)}]`)

/** The scene note in one audit part's reply. */
export function sceneNote(items: unknown[]): string {
  for (const item of items) {
    const scene = item && typeof item === 'object' ? text((item as { scene?: unknown }).scene) : ''
    if (scene) return scene
  }
  return ''
}

/** What the session says about a draft's subject: places spread over it, each
 *  with the lines round it. */
export function saidAbout(lines: readonly Line[], draft: DraftQuestion, places = PLACES_EACH): Line[] {
  const about = text(draft.about)
  if (!about) return []
  const name = about.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  const named = new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'iu')
  const found = lines.flatMap((line, i) => (named.test(line.text) ? [i] : []))
  const step = Math.max(1, found.length / places)
  const shown = new Set<number>()
  for (let n = 0; n < Math.min(places, found.length); n++) {
    const at = found[Math.floor(n * step)]
    for (let i = Math.max(0, at - BEFORE); i <= Math.min(lines.length - 1, at + AFTER); i++) shown.add(i)
  }
  // A long line is cut round the subject, not before it.
  const cut = (line: string) => {
    const from = Math.max(0, line.search(named) - LONGEST_LINE / 2)
    return `${from ? '…' : ''}${line.slice(from, from + LONGEST_LINE)}`
  }
  return [...shown].sort((a, b) => a - b).map((i) => ({ part: lines[i].part, text: cut(lines[i].text) }))
}

/** The questions to ask, then the ones the session answered, from the last
 *  reader's reply. */
export function readQuestionCheck(
  reply: string,
  drafts: readonly DraftQuestion[],
  shown: readonly (readonly Line[])[],
): { questions: DMQuestion[]; settled: number; joined: number } {
  const items = tryParseJson<unknown[]>(reply, '[')
  const left = new Set(drafts.map((_, i) => i))
  const asked: Array<{ at: number; question: DMQuestion }> = []
  const take = (ids: unknown): number[] =>
    [...new Set(Array.isArray(ids) ? ids.map((id) => Number(/^\s*D?(\d+)\s*$/i.exec(String(id))?.[1]) - 1) : [])]
      .filter((i) => left.has(i))
      .sort((a, b) => a - b)
  const answered: DMQuestion[] = []
  let settled = 0
  let joined = 0

  for (const raw of Array.isArray(items) ? items : []) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const question = text(item.question)
    if (question) {
      const ids = take(item.ask)
      if (!ids.length) continue
      ids.forEach((i) => left.delete(i))
      joined += ids.length - 1
      const moment = text(item.moment)
      const why = text(item.why)
      asked.push({
        at: ids[0],
        question: { ...asDrafted(drafts[ids[0]]), question, ...(moment ? { moment } : {}), ...(why ? { why } : {}) },
      })
      continue
    }
    const answer = text(item.answer)
    const proof = plain(text(item.line))
    if (!answer || proof.split(' ').length < FEWEST_WORDS) continue
    const ids = take(item.settled).filter((i) => shown[i].some((line) => plain(line.text).includes(proof)))
    if (!ids.length) continue
    ids.forEach((i) => left.delete(i))
    settled += ids.length
    const [first] = ids
    answered.push({
      ...asDrafted(drafts[first]),
      // Two parts may number their questions alike, and an answer typed for an
      // asked one must not land here.
      id: `settled-${first + 1}`,
      // One answer to several drafts is shown once, with all it answers.
      question: [...new Set(ids.map((i) => drafts[i].question))].join(' '),
      settled: { answer, line: shown[first].find((line) => plain(line.text).includes(proof))!.text },
    })
  }
  for (const i of left) asked.push({ at: i, question: asDrafted(drafts[i]) })
  return {
    questions: [...asked.sort((a, b) => a.at - b.at).map((a) => a.question), ...answered],
    settled,
    joined,
  }
}

/** Every draft settled, joined or worded by one request that knows the whole
 *  session; the drafts as they are when it gives nothing usable. */
export async function checkQuestions(args: {
  drafts: readonly DraftQuestion[]
  /** Each audit part's scene note, '' where it left none. */
  scenes: readonly string[]
  /** Each audit part's grounded transcript. */
  parts: readonly string[]
  kbConcat: string
  route: SingleRequestRoute
}): Promise<DMQuestion[]> {
  const { drafts, scenes, parts, kbConcat, route } = args
  if (!drafts.length) return []
  const lines = parts.flatMap((part, i) =>
    part
      .split('\n')
      .filter((line) => line.trim())
      .map((line) => ({ part: i, text: withCharacter(line.trim()) })),
  )
  const places = Math.max(1, Math.min(PLACES_EACH, Math.floor(PLACES_IN_ALL / drafts.length)))
  const shown = drafts.map((draft, i) => (i < PLACES_IN_ALL ? saidAbout(lines, draft, places) : []))
  const reply = await singleRequest({
    prompt: questionCheckPrompt({ drafts, shown, scenes, kbConcat }),
    route,
    label: 'Phase 2 (Audit) — questions against the whole session',
    failedEvent: 'question_check_failed',
    expectJson: '[',
  })
  const { questions, settled, joined } = readQuestionCheck(reply, drafts, shown)
  runLog('pipeline', { event: 'question_check', drafts: drafts.length, asked: toAsk(questions).length, settled, joined })
  return questions
}
