/** @vitest-environment jsdom */
//
// Laugh marks may add to what Extras picks and change nothing else: the
// prompts every other call sends must be the ones sent without them.

import { beforeEach, describe, expect, it, vi } from 'vitest'

const provider: { current: LLMProvider | null } = { current: null }

vi.mock('@shared/engine/providers/providers/index', async () => ({
  ...(await vi.importActual<object>('@shared/engine/providers/providers/index')),
  ensureProvidersInitialized: vi.fn(async () => undefined),
  getActiveProvider: vi.fn(() => provider.current),
  getCloudProvider: vi.fn(() => provider.current),
}))
vi.mock('@shared/engine/providers/providers/settings', async () => ({
  ...(await vi.importActual<object>('@shared/engine/providers/providers/settings')),
  isLocalProvider: vi.fn(() => false),
}))
vi.mock('@shared/engine/corrections/glossary', () => ({
  getGlossary: vi.fn(async () => ({ version: 1, safeReplacements: [], contextualHints: [] })),
  subscribeGlossary: vi.fn(() => () => {}),
}))
vi.mock('@shared/engine/lore/aliasIndexClient', () => ({
  getAliasIndex: vi.fn(async () => null),
  getRetrievalProfile: vi.fn(async () => null),
}))

import { runPhase1, runPhase2, runPhase3, runPhase4 } from '@shared/engine/pipeline/pipeline'
import { repairRefusal } from './repair'
import type { LLMProvider } from '@shared/engine/providers/providers/llm'

// Invented lines on placeholder names; never real session dialogue.
const PLAIN = Array.from({ length: 30 }, (_, i) => `[${i === 13 ? 'PC-Beta' : 'PC-Alpha'}] We argue with the mule, part ${i}.`).join('\n')
const MARKED = PLAIN.replace('part 14.', 'part 14. [table laughed]')
const BASE = {
  jests: ['The mule won.'],
  gore: [],
  quotes: [{ speaker: 'PC-Alpha', line: 'We argue with the mule, part 3.', kind: 'funny' }],
}
const MORE = {
  jests: ['The mule won.'],
  quotes: [{ speaker: 'PC-Alpha', line: 'We argue with the mule, part 14. [table laughed]', kind: 'funny' }],
}

const SECOND_LOOK = 'THE TABLE LAUGHED HERE'
let secondLook: () => string
let lastSort: string
let picked: typeof BASE

let prompts: string[]
let thinking: Array<number | undefined>
/** Answers every step, and starts a fresh list of what was asked. */
function newProvider() {
  prompts = []
  thinking = []
  provider.current = {
    name: 'gemini',
    generate: async ({ userPrompt, thinkingBudget }) => {
      prompts.push(userPrompt)
      thinking.push(thinkingBudget)
      return {
        text: userPrompt.includes(SECOND_LOOK) ? secondLook() : userPrompt.includes('{"keep"') ? lastSort : JSON.stringify(picked),
        usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
      }
    },
    getNextDelayMs: () => 0,
    listModels: async () => [],
  } as LLMProvider
}

beforeEach(() => {
  secondLook = () => JSON.stringify(MORE)
  lastSort = '{"keep": ["Q1", "J1"]}'
  picked = BASE
  newProvider()
})

const common = { kb: [], dmAnswers: {}, callbacks: { onEvent: () => {} }, cloudProvider: 'gemini' as const, geminiTier: 'paid' as const }

describe('Extras on a transcript marked where the table laughed', () => {
  it('picks exactly as before, then adds what one second look found', async () => {
    const before = await runPhase4({ ...common, groundedTranscript: PLAIN })
    const plainPrompts = prompts
    newProvider()
    const after = await runPhase4({ ...common, groundedTranscript: MARKED })

    expect(prompts.slice(0, -1)).toEqual(plainPrompts)
    const last = prompts.at(-1)!
    expect(last).toContain(SECOND_LOOK)
    expect(last).toContain('part 14.')
    expect(last).not.toContain('part 25.')
    expect(last).toContain('We argue with the mule, part 3.')
    expect(after.jests).toEqual(before.jests)
    expect(after.quotes).toEqual([
      ...before.quotes,
      { speaker: 'PC-Alpha', line: 'We argue with the mule, part 14.', kind: 'funny' },
    ])
  })

  it('goes by the thinking setting in every request of the step', async () => {
    // Enough picks for the final sort to be asked for.
    picked = { ...BASE, jests: ['The mule won.', 'The mule sat down.'] }
    await runPhase4({ ...common, groundedTranscript: MARKED, thinkingOn: false })
    // The part, the final sort and the second look.
    expect(prompts).toHaveLength(3)
    expect(thinking).toEqual([0, 0, 0])
    newProvider()
    await runPhase4({ ...common, groundedTranscript: MARKED })
    expect(thinking).toEqual([undefined, undefined, undefined])
  })

  it('keeps the lines behind a jest it adds, and only lines that were said', async () => {
    const said = [
      { speaker: 'PC-Beta', line: 'We argue with the mule, part 13.' },
      { speaker: 'PC-Alpha', line: 'We argue with the mule, part 14. [table laughed]' },
    ]
    const invented = { speaker: 'PC-Alpha', line: 'The mule demands a lawyer.' }
    secondLook = () => JSON.stringify({ jests: [{ moment: 'The mule argued back.', exchange: [...said, invented] }], quotes: [] })
    const after = await runPhase4({ ...common, groundedTranscript: MARKED })
    expect(after.jests).toEqual(['The mule won.', 'The mule argued back.'])
    const kept = after.exchanges?.['The mule argued back.'].map((t) => t.line)
    expect(kept).toEqual(['We argue with the mule, part 13.', 'We argue with the mule, part 14.'])
  })

  it.each([
    ['is not readable', () => 'sorry, no'],
    ['is empty', () => '{}'],
    ['fails', () => { throw new Error('the model is away') }],
  ])('keeps every pick, and says what was missed, when the second look %s', async (_what, answer) => {
    secondLook = answer
    const before = await runPhase4({ ...common, groundedTranscript: PLAIN })
    expect(await runPhase4({ ...common, groundedTranscript: MARKED })).toEqual({ ...before, unchecked: { laughs: ['quotes', 'jests'] } })
  }, 30_000)

  it.each([
    ['refuses it', "I can't help with that.", { sort: ['quotes', 'jests', 'gore'] }],
    ['does it', '{"keep": ["Q1", "J1"]}', undefined],
  ])('says so when the AI %s: the last sort', async (_what, answer, unchecked) => {
    lastSort = answer
    picked = { ...BASE, jests: ['The mule won.', ...Array.from({ length: 20 }, (_, i) => `Bray ${i}.`)] }
    const lists = await runPhase4({ ...common, groundedTranscript: MARKED })
    expect(lists.unchecked).toEqual(unchecked)
    expect(lists.jests).toContain('The mule won.')
  })

  it('more quotes than the main set holds are sorted into it, and what a laugh adds takes the weakest place', async () => {
    const at = [1, 5, 9, 17, 21, 25, 28]
    picked = { ...BASE, quotes: at.map((n) => ({ speaker: 'PC-Alpha', line: `We argue with the mule, part ${n}.`, kind: 'funny' })) }
    lastSort = '{"keep": ["Q1","Q2","Q3","Q4","Q5","Q6","J1"], "copies": {"Q7": "Q6"}, "main": ["Q6","Q5","Q3","Q2","Q1"]}'
    const lists = await runPhase4({ ...common, groundedTranscript: MARKED })
    expect(prompts.filter((p) => p.includes('put up to 5 Q ids'))).toHaveLength(1)
    expect(lists.quotes.map((q) => [q.line.match(/\d+/)?.[0], q.more === true])).toEqual([
      ['1', true], ['5', false], ['9', false], ['14', false], ['17', true], ['21', false], ['25', false],
    ])
    // Stopped after the sort and carried on: the marks of the first are gone.
    const again = await runPhase4({ ...common, groundedTranscript: PLAIN, startChunkIndex: 1, priorExtras: { ...lists, quotes: lists.quotes.map((q) => ({ ...q, more: true as const, joke: 'Old' })) } })
    expect(again.quotes.filter((q) => !q.more)).toHaveLength(5)
    expect(again.quotes.some((q) => q.joke)).toBe(false)
    lastSort = '{"keep": ["Q1","Q2","Q3","Q4","Q5","Q6","J1"], "copies": {"Q7": "Q6"}}'
    const unsorted = await runPhase4({ ...common, groundedTranscript: MARKED })
    expect(unsorted.quotes).toHaveLength(7)
    expect(unsorted.quotes.some((q) => q.more)).toBe(false)
  })

  it('a merry evening is looked at in up to three requests, and one that fails costs only its own', async () => {
    const night = (laughed: boolean) =>
      Array.from({ length: 900 }, (_, i) => `[PC-Alpha] We argue with the mule, part ${i}.${laughed && i % 20 === 19 ? ' [table laughed]' : ''}`).join('\n')
    let look = 0
    secondLook = () => {
      look += 1
      if (look === 2) throw new Error('the model is away')
      return JSON.stringify({ jests: [`Bray, look ${look}.`], quotes: [] })
    }
    const lists = await runPhase4({ ...common, groundedTranscript: night(true), chunkSizeChars: 14_000 })
    expect(prompts.filter((p) => p.includes(SECOND_LOOK))).toHaveLength(3)
    expect(prompts.at(-1)).toContain('Bray, look 1.')
    expect(lists.jests).toEqual(['The mule won.', 'Bray, look 1.', 'Bray, look 3.'])
    expect(lists.unchecked).toEqual({ laughs: ['quotes', 'jests'] })
  })

  it('a spending limit reached during it stops the run, with what was found so far shown', async () => {
    const limit = Object.assign(new Error('over the limit'), { isRunSpendCap: true })
    secondLook = () => { throw limit }
    await expect(runPhase4({ ...common, groundedTranscript: MARKED })).rejects.toBe(limit)
  })

  it('does not look again when only the gore list is being redone', async () => {
    await runPhase4({ ...common, groundedTranscript: MARKED, categories: ['gore'] })
    expect(prompts.some((p) => p.includes(SECOND_LOOK))).toBe(false)
  })
})

describe('the other steps', () => {
  it('grounding is told to keep the mark, and only when there is one', async () => {
    const ground = (rawTranscript: string) =>
      runPhase1({ rawTranscript, kb: [], callbacks: common.callbacks, cloudProvider: 'gemini', geminiTier: 'paid' })
    await ground(PLAIN)
    expect(prompts.join()).not.toContain('LAUGHTER MARKERS')
    newProvider()
    await ground(MARKED)
    expect(prompts.join()).toContain('LAUGHTER MARKERS')
  })

  it('the audit never sees it, and its fixes keep it', async () => {
    const raw = (text: string) => text.replace('part 2.', 'part two.')
    await runPhase2({ ...common, rawTranscript: raw(PLAIN), groundedTranscript: PLAIN })
    const plainPrompts = prompts
    newProvider()
    const fix = { original: 'with the mule, part 14.', corrected: 'with the mole, part 14.' }
    const answer = provider.current!.generate
    provider.current!.generate = async (...args) => ({ ...(await answer(...args)), text: JSON.stringify([{ fix }]) })
    const audit = await runPhase2({ ...common, rawTranscript: raw(MARKED), groundedTranscript: MARKED })
    expect(plainPrompts).toHaveLength(1)
    expect(prompts).toEqual(plainPrompts)
    expect(audit.groundedTranscript).toContain('with the mole, part 14. [table laughed]')
  })

  it('the chronicle never sees it', async () => {
    const write = (groundedTranscript: string) => runPhase3({ ...common, groundedTranscript, dmQuestions: [] })
    await write(PLAIN)
    const plainPrompts = prompts
    newProvider()
    await write(MARKED)
    expect(prompts).toEqual(plainPrompts)
  })
})

it('repairs an audit part from the text the audit read', async () => {
  const sent: string[] = []
  provider.current = {
    hasKey: () => true,
    generate: async (req: { userPrompt: string }) => (sent.push(req.userPrompt), { text: '[]' }),
  } as unknown as LLMProvider
  const repair = (rawTranscript: string) =>
    repairRefusal(
      { id: 'r1', phase: 'phase2_audit', chunkIndex: 2, totalChunks: 4, sourceSpan: 'span', refusedText: '', marker: '', chunkSizeChars: 400, repaired: false, at: '' } as unknown as Parameters<typeof repairRefusal>[0],
      { groundedTranscript: '', rawTranscript, chronicle: '', dmQuestions: [], dmAnswers: {}, kbConcat: '' },
      { target: { id: 'openrouter', label: 'OpenRouter', provider: 'openrouter', model: 'm', pays: '' } },
    )
  await repair(PLAIN)
  await repair(MARKED)
  expect(sent).toHaveLength(2)
  expect(sent[1]).toBe(sent[0])
})

describe('the first pick', () => {
  it('sends the lines with numbers and shows the lines behind the ones it gets back', async () => {
    picked = { ...BASE, quotes: [{ kind: 'funny', context: 'A mule.', from: 13, to: 15 }] } as unknown as typeof BASE
    const { quotes } = await runPhase4({ ...common, groundedTranscript: PLAIN })
    expect(prompts[0]).toContain('\n14. [PC-Beta] We argue with the mule, part 13.\n')
    expect(quotes).toMatchObject([{ context: 'A mule.', exchange: [12, 13, 14].map((n) => ({ line: `We argue with the mule, part ${n}.` })) }])
  })
  it.each([
    ['fragments are put together', { reassembleQuotes: true }],
    ['the source is a chronicle', { extrasSourceKind: 'chronicle' as const }],
  ])('has the words copied out when %s', async (_why, how) => {
    await runPhase4({ ...common, ...how, groundedTranscript: PLAIN })
    expect(prompts[0]).toContain('[PC-Beta] We argue with the mule, part 13.')
    expect(prompts[0]).not.toContain('14. [PC-Beta]')
  })
})
