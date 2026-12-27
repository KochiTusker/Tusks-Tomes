/** @vitest-environment jsdom */
//
// Integration coverage for the always-on Claude Code refusal tracking +
// per-phase marker injection (see chunkedGenerate). With the failsafe toggle
// OFF and the provider returning a refusal, every refused chunk must:
//   - emit an `auto_fallback {reason:'claude_refusal', repaired:false}` event
//     carrying a refusalId + sourceSpan,
//   - inject the per-phase output: a visible banner + hidden tag for Phase 3
//     (prose), the ungrounded passthrough for Phase 1, the empty `[]` sentinel
//     for Phase 2 (JSON).
//
// Mock shape mirrors pipeline.integration.test.ts, plus a claudeFailsafe mock
// so the in-run Gemini restore is deliberately skipped (we're testing the
// UNREPAIRED path).

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { GlossaryDocument } from '@shared/engine/corrections/glossary'

const mockProviderRef: { current: import('../../providers/lib/providers/mockProvider').MockProvider | null } = {
  current: null,
}
const glossaryDoc: GlossaryDocument = { version: 1, safeReplacements: [], contextualHints: [] }

vi.mock('@shared/engine/providers/providers/index', async () => {
  const actual = await vi.importActual<typeof import('@shared/engine/providers/providers/index')>('@shared/engine/providers/providers/index')
  return {
    ...actual,
    ensureProvidersInitialized: vi.fn(async () => undefined),
    getActiveProvider: vi.fn(() => mockProviderRef.current),
    getCloudProvider: vi.fn(() => mockProviderRef.current),
  }
})

vi.mock('@shared/engine/providers/providers/settings', async () => {
  const actual = await vi.importActual<typeof import('@shared/engine/providers/providers/settings')>('@shared/engine/providers/providers/settings')
  return {
    ...actual,
    isLocalProvider: vi.fn(() => false),
    getProviderSettings: vi.fn(() => ({
      providerId: 'gemini' as const,
      proModel: 'gemini-2.5-pro',
      flashModel: 'gemini-2.5-flash',
    })),
  }
})

vi.mock('@shared/engine/corrections/glossary', () => ({
  getGlossary: vi.fn(async () => glossaryDoc),
  subscribeGlossary: vi.fn(() => () => {}),
  putGlossary: vi.fn(),
}))

vi.mock('@shared/engine/lore/aliasIndexClient', () => ({
  getAliasIndex: vi.fn(async () => null),
  getRetrievalProfile: vi.fn(async () => null),
}))

// Failsafe OFF → no in-run Gemini restore; every refusal stays unrepaired.
vi.mock('@shared/engine/guardrails/claudeFailsafe', () => ({
  getClaudeFailsafeEnabled: vi.fn(() => false),
}))

import { runPhase1, runPhase2, runPhase3, runPhase4, type PipelineEvent } from '@shared/engine/pipeline/pipeline'
import { askInParts } from '@shared/engine/pipeline/askInParts'
import { wordCards } from '@shared/engine/pipeline/wordCards'
import { NO_HUMOUR_TASTE } from '@shared/contracts/humourTaste'
import { inventedWrapped } from '@shared/wrapped/invented.fixture'
import { LEFT_OUT } from '@shared/lib/neverShown'
import { getCloudProvider } from '@shared/engine/providers/providers/index'
import { MockProvider, mockResponse } from '../../providers/lib/providers/mockProvider'
import { cutShortCall, refusedCall } from '@shared/engine/providers/providers/shared'
import { putInForce, settingsInForce } from '@shared/engine/platform/settingsInForce'
import { parseRefusalMarkers } from '@shared/engine/pipeline/refusalDetection'

const REFUSAL = "I can't help with that — it violates my content policy."

function refusingProvider(): MockProvider {
  const p = new MockProvider({ name: 'gemini', nextDelayMs: 0 })
  p.setHandler(() => mockResponse(REFUSAL))
  mockProviderRef.current = p
  return p
}

function captureEvents() {
  const events: PipelineEvent[] = []
  return { events, onEvent: (e: PipelineEvent) => events.push(e) }
}

function refusalEvents(events: PipelineEvent[]) {
  return events.filter(
    (e): e is Extract<PipelineEvent, { type: 'auto_fallback' }> =>
      e.type === 'auto_fallback' && e.reason === 'claude_refusal',
  )
}

const RAW =
  '[Meera (Gaetan)] We march on the Obsidian Spire at dawn, blades drawn.\n' +
  '[Osagie (Ignacy)] Aye, and the Sun Blade hums for blood this morning.\n'.repeat(40)

describe('refusal tracking (failsafe OFF)', () => {
  beforeEach(() => {
    mockProviderRef.current = null
  })

  it('Phase 3 injects a visible banner + hidden tag and emits an unrepaired refusal event', async () => {
    refusingProvider()
    const cap = captureEvents()

    const chronicle = await runPhase3({
      groundedTranscript: RAW,
      dmQuestions: [],
      dmAnswers: {},
      kb: [],
      callbacks: { onEvent: cap.onEvent },
      cloudProvider: 'claudeCode',
    })

    // Banner + hidden tag landed in the prose output.
    expect(chronicle).toContain('Review & Repair Refusals')
    expect(parseRefusalMarkers(chronicle).length).toBeGreaterThan(0)
    expect(chronicle).not.toContain(REFUSAL) // refused text never silently kept

    const refusals = refusalEvents(cap.events)
    expect(refusals.length).toBeGreaterThan(0)
    const r = refusals[0]
    expect(r.repaired).toBe(false)
    expect(r.refusalId).toBeTruthy()
    expect(r.marker).toContain('TUSKS-REFUSAL')
    expect((r.transcriptExcerpt ?? '').length).toBeGreaterThan(0)
  })

  it.each(['openrouter', 'codex', 'gemini'] as const)('marks a part %s refuses in words and writes the rest', async (cloudProvider) => {
    const p = refusingProvider()
    let calls = 0
    p.setHandler(() => mockResponse(calls++ === 0 ? REFUSAL : 'The gate held until morning.'))
    const cap = captureEvents()

    const chronicle = await runPhase3({
      groundedTranscript: RAW,
      dmQuestions: [],
      dmAnswers: {},
      kb: [],
      callbacks: { onEvent: cap.onEvent },
      cloudProvider,
      chunkSizeChars: 1200,
    })

    expect(chronicle).toContain('The AI declined')
    expect(chronicle).toContain('The gate held until morning.')
    expect(chronicle).not.toContain(REFUSAL)
    expect(refusalEvents(cap.events)).toHaveLength(1)
    expect(refusalEvents(cap.events)[0].repaired).toBe(false)
  })

  it.each(['openrouter', 'codex', 'claudeCode', 'gemini'] as const)(
    'marks the part %s declines with an error, once, and writes every other one',
    async (cloudProvider) => {
      const p = refusingProvider()
      let calls = 0
      p.setHandler(() => {
        if (calls++ === 1) {
          const blocked = refusedCall('Google returned nothing: PROHIBITED_CONTENT')
          // Google's fixed filter, which once had the part joined to the one before it.
          throw cloudProvider === 'gemini' ? Object.assign(blocked, { isProhibitedContent: true }) : blocked
        }
        return mockResponse(`The gate held until morning, part ${calls}. `.repeat(5))
      })
      const cap = captureEvents()

      const chronicle = await runPhase3({
        groundedTranscript: RAW,
        dmQuestions: [],
        dmAnswers: {},
        kb: [],
        callbacks: { onEvent: cap.onEvent },
        cloudProvider,
        geminiTier: 'paid',
        chunkSizeChars: 1200,
      })

      const [refusal, ...more] = refusalEvents(cap.events)
      expect(more).toEqual([])
      expect(refusal).toMatchObject({ provider: 'gemini', chunkIndex: 1, repaired: false })
      expect(refusal.transcriptExcerpt?.length).toBeGreaterThan(0)
      // One call for each part and none twice; every other part is there.
      expect(calls).toBe(refusal.totalChunks)
      expect(chronicle.match(/part 1\./g)).toHaveLength(5)
      expect(chronicle.match(/part 3\./g)).toHaveLength(5)
      expect(parseRefusalMarkers(chronicle)).toEqual([refusal.refusalId])
    },
  )

  it('grounding, the audit and extras carry on past a declined part, and record it', async () => {
    refusingProvider().setHandler(() => {
      throw refusedCall('blocked')
    })
    const cap = captureEvents()
    const common = { kb: [], callbacks: { onEvent: cap.onEvent }, cloudProvider: 'openrouter' as const }
    expect((await runPhase1({ ...common, rawTranscript: RAW })).length).toBeGreaterThan(50)
    const audit = await runPhase2({ ...common, rawTranscript: RAW, groundedTranscript: RAW.replace(/Obsidian Spire/g, 'Gilded Tower') })
    expect(audit.questions).toEqual([])
    const extras = await runPhase4({ ...common, groundedTranscript: RAW, dmAnswers: {} })
    expect(extras.declined?.length).toBeGreaterThan(0)
    expect(new Set(refusalEvents(cap.events).map((e) => e.phase))).toEqual(new Set(['phase1_ground', 'phase2_audit', 'phase4_extras']))
  })

  it('extras, one part at a time: a passage the AI refused is not sent again as background to the next part', async () => {
    const before = settingsInForce().parallelPrep
    putInForce({ parallelPrep: false })
    onTestFinished(() => void putInForce({ parallelPrep: before }))
    const night = Array.from({ length: 600 }, (_, i) => `[Zuri] Event ${i}: the bell rang over the harbour.`).join('\n')
    const backgrounds = async (refused: number) => {
      const seen: boolean[] = []
      refusingProvider().setHandler((req) => {
        const part = Number(/# TRANSCRIPT CHUNK (\d+)\//.exec(req.userPrompt)?.[1])
        if (part) seen[part - 1] = req.userPrompt.includes('BACKGROUND ONLY')
        if (part === refused) throw refusedCall('blocked')
        return mockResponse('{"jests": [], "gore": [], "quotes": []}')
      })
      await runPhase4({
        groundedTranscript: night, dmAnswers: {}, kb: [], callbacks: { onEvent: () => {} },
        cloudProvider: 'openrouter', chunkSizeChars: 8_000,
      })
      return seen.slice(0, 4)
    }
    expect(await backgrounds(0)).toEqual([false, true, true, true])
    expect(await backgrounds(2)).toEqual([false, true, false, true])
  })

  describe('a part the free Google key did not write', () => {
    const blocked = () => Object.assign(refusedCall('PROHIBITED_CONTENT'), { isProhibitedContent: true })
    const busy = () => Object.assign(new Error('503 Service Unavailable'), { status: 503 })
    const stopped = () => new DOMException('Aborted', 'AbortError')
    const run = async (free: () => Error, paid: () => unknown, signal?: AbortSignal) => {
      const p = refusingProvider()
      Object.assign(p, { hasKey: () => true })
      let calls = 0
      p.setHandler(() => {
        calls += 1
        if (calls === 1) throw free()
        const answer = calls === 2 ? paid() : 'The gate held until morning. '.repeat(8)
        if (typeof answer !== 'string') throw answer
        return mockResponse(answer)
      })
      const cap = captureEvents()
      const chronicle = await runPhase3({
        groundedTranscript: RAW,
        dmQuestions: [],
        dmAnswers: {},
        kb: [],
        callbacks: { onEvent: cap.onEvent, signal },
        cloudProvider: 'gemini',
        geminiTier: 'free',
        chunkSizeChars: 1200,
      })
      return { chronicle, calls, refusals: refusalEvents(cap.events) }
    }

    it('is not sent to the paid one when Google blocked it for its content', async () => {
      vi.mocked(getCloudProvider).mockClear()
      const { chronicle, calls, refusals } = await run(blocked, () => 'The gate held until morning. '.repeat(8))
      expect(refusals).toHaveLength(1)
      expect(parseRefusalMarkers(chronicle)).toEqual([refusals[0].refusalId])
      expect(calls).toBe(refusals[0].totalChunks)
      expect(vi.mocked(getCloudProvider).mock.calls.filter(([, o]) => o?.geminiTier === 'paid')).toEqual([])
    })

    it('is asked of the paid one in smaller pieces when that reaches its limit', async () => {
      const { chronicle, calls, refusals } = await run(busy, () => cutShortCall('no text'))
      expect(refusals).toEqual([])
      expect(chronicle).toContain('The gate held until morning.')
      expect(calls).toBeGreaterThanOrEqual(4)
    })

    it.each([
      ['too busy, then refused in words', busy, () => REFUSAL],
      ['too busy, then blocked', busy, blocked],
    ])('marks it: %s', async (_name, free, paid) => {
      const { chronicle, refusals } = await run(free, paid)
      expect(refusals).toHaveLength(1)
      expect(chronicle).not.toContain(REFUSAL)
      expect(chronicle).toContain('The gate held until morning.')
      expect(parseRefusalMarkers(chronicle)).toEqual([refusals[0].refusalId])
    })

    it('a pause or the spending limit during it stops the run', async () => {
      const limit = Object.assign(new Error('over the limit'), { isRunSpendCap: true })
      await expect(run(busy, () => limit)).rejects.toThrow('over the limit')
      const pause = new AbortController()
      const paid = () => {
        pause.abort()
        return stopped()
      }
      await expect(run(busy, paid, pause.signal)).rejects.toThrow('Aborted')
    })
  })

  describe('an answer that stops part-way', () => {
    // Numbered, so that what goes missing can be named.
    const TALK = Array.from({ length: 60 }, (_, i) => `[PC-Alpha (Name)] Event ${i + 1}: bell${i} rang while guard${i} counted coin${i} by door${i}.`)
    const SESSION = TALK.join('\n')
    const events = (text: string) => TALK.flatMap((_, i) => (text.includes(`Event ${i + 1}:`) ? [i + 1] : []))
    const ALL = TALK.map((_, i) => i + 1)
    /** The lines a request is about, as it has them: grounding sends a short
     *  mark in place of who speaks. */
    const asked = (prompt: string) => prompt.split('\n').filter((l) => /(?:»|\]) Event \d+: bell/.test(l))
    const story = (lines: string[]) => lines.map((l) => `${/Event \d+:/.exec(l)![0]} and so it went, bell after bell.`).join('\n')
    const go = (p: MockProvider, answer: (lines: string[], call: number, whole: number) => ReturnType<typeof mockResponse>) => {
      let most = 0
      p.setHandler((req, call) => {
        const lines = asked(req.userPrompt)
        most = Math.max(most, lines.length)
        return answer(lines, call, most)
      })
    }
    const cut = (text: string) => ({ ...mockResponse(text), cutShort: true as const })
    const ground = (cap: ReturnType<typeof captureEvents>) =>
      runPhase1({ rawTranscript: SESSION, kb: [], callbacks: { onEvent: cap.onEvent }, cloudProvider: 'openrouter' })
    const tell = (cap: ReturnType<typeof captureEvents>) =>
      runPhase3({ groundedTranscript: SESSION, dmQuestions: [], dmAnswers: {}, kb: [], callbacks: { onEvent: cap.onEvent }, cloudProvider: 'openrouter' })

    it.each([
      ['the provider says so', cut],
      ['the provider calls it finished', mockResponse],
    ])('grounding: asked again in halves, and every event is there, when %s', async (_name, reply) => {
      const p = refusingProvider()
      go(p, (lines, _call, whole) => (lines.length === whole ? reply(lines.slice(0, lines.length / 2).join('\n')) : mockResponse(lines.join('\n'))))
      const cap = captureEvents()
      expect(events(await ground(cap))).toEqual(ALL)
      expect(p.calls).toHaveLength(3)
      expect(refusalEvents(cap.events)).toEqual([])
    })

    it.each([
      ['gemini-4-hydrogen', 1],
      ['gemini-3.8-flash', 3],
    ])('one that thinks past the usual limit is written once where the AI has more room: %s', async (model, requests) => {
      const p = refusingProvider()
      const needed = 40_000
      p.setHandler((req) => {
        const lines = asked(req.userPrompt)
        const written = req.maxOutputTokens < needed && lines.length > 40 ? lines.slice(0, 20) : lines
        return written.length < lines.length ? cut(story(written)) : mockResponse(story(lines))
      })
      const chronicle = await runPhase3({
        groundedTranscript: SESSION, dmQuestions: [], dmAnswers: {}, kb: [], callbacks: { onEvent: captureEvents().onEvent }, cloudProvider: 'gemini', model,
      })
      expect(events(chronicle)).toEqual(ALL)
      expect(p.calls).toHaveLength(requests)
    })

    it.each([
      ['half of it, every time', (lines: string[]) => mockResponse(lines.slice(0, Math.floor(lines.length / 2)).join('\n'))],
      ['chat', () => mockResponse('Sure! Here is what I noticed about your session.')],
      ['nothing before its limit', () => { throw cutShortCall('no text') }],
    ])('grounding: the transcript keeps every event, and the part is named, when the answer is %s', async (_name, answer) => {
      go(refusingProvider(), answer)
      const cap = captureEvents()
      const transcript = await ground(cap)
      expect(events(transcript)).toEqual(ALL)
      expect(transcript).not.toContain('Sure!')
      const [record, ...more] = refusalEvents(cap.events)
      expect(more).toEqual([])
      expect(record).toMatchObject({ phase: 'phase1_ground', repaired: false })
      // Repair finds the part in the transcript by these words.
      expect(transcript).toContain(record.transcriptExcerpt!.trim())
      expect(events(record.transcriptExcerpt!)).toEqual(ALL)
    })

    it('a refusal is not grounding, though the table said the same words', async () => {
      const p = refusingProvider()
      p.setHandler(() => mockResponse(REFUSAL))
      const cap = captureEvents()
      const said = `[PC-Alpha (Name)] ${REFUSAL}\n${SESSION}`
      const transcript = await runPhase1({ rawTranscript: said, kb: [], callbacks: { onEvent: cap.onEvent }, cloudProvider: 'openrouter' })
      expect(events(transcript)).toEqual(ALL)
      expect(refusalEvents(cap.events)).toHaveLength(1)
    })

    it('the chronicle: written in pieces, in order', async () => {
      const p = refusingProvider()
      go(p, (lines, _call, whole) => (lines.length === whole ? cut(story(lines.slice(0, 20))) : mockResponse(story(lines))))
      const cap = captureEvents()
      expect(events(await tell(cap))).toEqual(ALL)
      expect(refusalEvents(cap.events)).toEqual([])
    })

    it('the chronicle: what was written stays, with a mark where it stops, when smaller pieces stop too', async () => {
      go(refusingProvider(), (lines) => cut(story(lines.slice(0, Math.floor(lines.length / 2)))))
      const cap = captureEvents()
      const chronicle = await tell(cap)
      expect(events(chronicle)).toEqual(ALL.slice(0, 30))
      expect(chronicle).toContain('Cut short')
      const [record, ...more] = refusalEvents(cap.events)
      expect(more).toEqual([])
      expect(parseRefusalMarkers(chronicle)).toEqual([record.refusalId])
      // Repair writes the whole part again, so all of it is what gets replaced.
      expect(chronicle.trim()).toBe(record.marker!.trim())
    })

    it('the chronicle: chat never becomes its first line', async () => {
      go(refusingProvider(), () => mockResponse('Sure! Here is what I noticed about your session.'))
      const cap = captureEvents()
      expect(await tell(cap)).not.toContain('Sure!')
      expect(refusalEvents(cap.events)).toHaveLength(1)
    })

    it('the audit: questions from the halves are asked once each, under ids of their own', async () => {
      const p = refusingProvider()
      const said = (...questions: string[]) => JSON.stringify(questions.map((question, i) => ({ id: `q-1-${i + 1}`, question })))
      p.setHandler((_req, call) => mockResponse([said('Who rang?').slice(0, -4), said('Who rang?', 'Who fell?'), said('Who rang?', 'Who ran?')][call] ?? '[]'))
      const { questions } = await runPhase2({ rawTranscript: SESSION, groundedTranscript: SESSION.replace(/coin/g, 'crown'), kb: [], callbacks: { onEvent: () => {} }, cloudProvider: 'openrouter' })
      expect(questions.map((q) => q.question)).toEqual(['Who rang?', 'Who fell?', 'Who ran?'])
      expect(new Set(questions.map((q) => q.id)).size).toBe(3)
    })

    it('extras: a list that stops in the middle is asked for in halves', async () => {
      const p = refusingProvider()
      p.setHandler((_req, call) => mockResponse(call === 0 ? '{"jests": ["The bell jo' : `{"jests": ["Joke ${call}"], "gore": [], "quotes": []}`))
      const cap = captureEvents()
      const extras = await runPhase4({ groundedTranscript: SESSION, dmAnswers: {}, kb: [], callbacks: { onEvent: cap.onEvent }, cloudProvider: 'openrouter' })
      expect(extras.jests).toEqual(expect.arrayContaining(['Joke 1', 'Joke 2']))
      expect(refusalEvents(cap.events)).toEqual([])
    })

    describe('what is asked beside a run', () => {
      const found = async (handler: Parameters<MockProvider['setHandler']>[0]) => {
        refusingProvider().setHandler(handler)
        const answers: unknown[] = []
        await askInParts({
          parts: [SESSION], session: null, signal: new AbortController().signal, called: 'Things that happened', prompt: (part) => part,
          answers: 'list', onAnswer: (answer, _part, declined) => answers.push({ found: answer?.moments, declined }),
        })
        return answers
      }
      it.each([
        ['breaks off', () => mockResponse('{"moments": ["Part')],
        ['is said to be cut short', () => cut('{"moments": []}')],
        ['ends before it wrote anything', () => { throw cutShortCall('no text') }],
      ])('an answer that %s is asked for in halves, and is no refusal', async (_how, first) => {
        expect(await found((_req, call) => (call === 0 ? first() : mockResponse(`{"moments": ["Part ${call}"]}`)))).toEqual([{ found: ['Part 1', 'Part 2'], declined: false }])
      })
      it('a refusal is one, and is not asked again', async () => {
        expect(await found(() => mockResponse(REFUSAL))).toEqual([{ found: undefined, declined: true }])
      })
      it('an AI that chats when asked for card words is asked a few times, and has refused nothing', async () => {
        const made = inventedWrapped(30)
        let asked = 0
        refusingProvider().setHandler(() => {
          asked += 1
          return mockResponse('Here is a fun idea for your cards, all about geese and a very long bridge.')
        })
        const { words, cards, refused } = await wordCards({ made, taste: NO_HUMOUR_TASTE, session: null, signal: new AbortController().signal })
        expect(cards).toBeGreaterThan(8)
        expect([words, refused]).toEqual([{}, []])
        expect(asked).toBeLessThan(cards)
      })
    })
  })

  it('an ordinary failure still stops the run', async () => {
    refusingProvider().setHandler(() => {
      throw new Error('Insufficient credits')
    })
    await expect(
      runPhase3({ groundedTranscript: RAW, dmQuestions: [], dmAnswers: {}, kb: [], callbacks: { onEvent: () => {} }, cloudProvider: 'openrouter' }),
    ).rejects.toThrow('Insufficient credits')
  })

  it('leaves out only the sentence no AI may write, whichever AI wrote it', async () => {
    refusingProvider().setHandler(() => mockResponse(`The gate fell. Something sexual about a child. They ran.${' The road went on.'.repeat(20)}`))

    const chronicle = await runPhase3({
      groundedTranscript: RAW,
      dmQuestions: [],
      dmAnswers: {},
      kb: [],
      callbacks: { onEvent: () => {} },
      cloudProvider: 'openrouter',
    })

    expect(chronicle).toContain(`The gate fell. ${LEFT_OUT} They ran.`)
  })

  it('Phase 1 passes the ungrounded chunk through (no banner) but still records the refusal', async () => {
    refusingProvider()
    const cap = captureEvents()

    const grounded = await runPhase1({
      rawTranscript: RAW,
      kb: [],
      callbacks: { onEvent: cap.onEvent },
      cloudProvider: 'claudeCode',
    })

    // Grounding feeds downstream phases → never a banner in the transcript.
    expect(parseRefusalMarkers(grounded)).toEqual([])
    expect(grounded).not.toContain('Review & Repair Refusals')
    expect(grounded.length).toBeGreaterThan(50) // passthrough, not blank

    const refusals = refusalEvents(cap.events)
    expect(refusals.length).toBeGreaterThan(0)
    expect(refusals[0].repaired).toBe(false)
    expect(refusals[0].marker).toBe('') // manifest-only, no inline anchor
  })

  it('Phase 2 keeps valid empty JSON output and records the refusal (manifest-only)', async () => {
    refusingProvider()
    const cap = captureEvents()

    // Grounded must differ from raw or the audit-skip short-circuits every
    // chunk (no provider call → no refusal).
    const grounded = RAW.replace(/Obsidian Spire/g, 'Gilded Tower')

    const { questions } = await runPhase2({
      kb: [],
      rawTranscript: RAW,
      groundedTranscript: grounded,
      callbacks: { onEvent: cap.onEvent },
      cloudProvider: 'claudeCode',
    })

    // Refused audit chunks degrade to empty — no questions, no crash.
    expect(Array.isArray(questions)).toBe(true)
    expect(questions).toHaveLength(0)

    const refusals = refusalEvents(cap.events)
    expect(refusals.length).toBeGreaterThan(0)
    expect(refusals[0].repaired).toBe(false)
    expect(refusals[0].marker).toBe('')
    // chunkSizeChars recorded so a repair can re-derive the raw span.
    expect(refusals[0].chunkSizeChars).toBeGreaterThan(0)
  })
})

describe('Claude Code refusal tracking — JSON phases answer short by design', () => {
  beforeEach(() => {
    mockProviderRef.current = null
  })

  it('Phase 2 keeps a short, valid question list from a ~40k-char prompt', async () => {
    const answer = JSON.stringify([
      {
        id: 'q-1-1',
        question: 'Which item came up on the reward wheel at the start of the session?',
        context: 'The raw transcript garbles the item name.',
      },
    ])
    const p = new MockProvider({ name: 'gemini', nextDelayMs: 0 })
    p.setHandler(() => mockResponse(answer))
    mockProviderRef.current = p
    const cap = captureEvents()

    const raw = Array.from({ length: 260 }, (_, i) =>
      i % 2
        ? `[Meera (Player 1)] Line ${i}: we spin the reward wheel under the Obsidian Spire.`
        : `[Dungeon Master (DM)] Line ${i}: the wheel clicks past the Sun Blade and slows.`,
    ).join('\n')
    const grounded = raw.replace(/Obsidian Spire/g, 'Gilded Tower')

    const { questions } = await runPhase2({
      kb: [],
      rawTranscript: raw,
      groundedTranscript: grounded,
      callbacks: { onEvent: cap.onEvent },
      cloudProvider: 'claudeCode',
    })

    // The case that misfired: an answer far below 2% of the prompt.
    const promptChars = p.calls[0].req.userPrompt?.length ?? 0
    expect(promptChars).toBeGreaterThan(35_000)
    expect(answer.length).toBeLessThan(promptChars * 0.02)

    expect(refusalEvents(cap.events)).toHaveLength(0)
    expect(questions.length).toBeGreaterThan(0)
    expect(questions[0].question).toContain('reward wheel')
  })

  it('Phase 2 accepts "[]" — nothing to ask — without recording a refusal', async () => {
    const p = new MockProvider({ name: 'gemini', nextDelayMs: 0 })
    p.setHandler(() => mockResponse('[]'))
    mockProviderRef.current = p
    const cap = captureEvents()

    await runPhase2({
      kb: [],
      rawTranscript: RAW,
      groundedTranscript: RAW.replace(/Obsidian Spire/g, 'Gilded Tower'),
      callbacks: { onEvent: cap.onEvent },
      cloudProvider: 'claudeCode',
    })

    expect(p.calls.length).toBeGreaterThan(0)
    expect(refusalEvents(cap.events)).toHaveLength(0)
  })
})

describe('lines an AI drops while it corrects names', () => {
  const said = Array.from({ length: 40 }, (_, i) => `[PC-Alpha (Player 1)] Line ${i} about Karl and the tower door.`)
  said[7] = '[DM (DM)] That is what the barmaid said, and louder.'
  said[8] = '[PC-Alpha (Player 1)] You are all disgusting.'

  const correct = async (change: (line: string, i: number) => string | null, lines = said) => {
    const p = new MockProvider({ name: 'gemini', nextDelayMs: 0 })
    p.setHandler((req) => {
      const sent = /# RAW TRANSCRIPT CHUNK [^\n]*\n([\s\S]*?)\n\n# OUTPUT/.exec(req.userPrompt!)![1].split('\n')
      return mockResponse(sent.flatMap((l) => change(l.replaceAll('Karl', 'Kaal'), Number(/^«(\d+)»/.exec(l)![1]) - 1) ?? []).join('\n'))
    })
    mockProviderRef.current = p
    const events: PipelineEvent[] = []
    const text = await runPhase1({
      rawTranscript: lines.join('\n'),
      kb: [],
      callbacks: { onEvent: (e) => events.push(e) },
      cloudProvider: 'claudeCode',
      chunkSizeChars: 700,
    })
    return { lines: text.split('\n').filter(Boolean), missing: events.filter((e) => e.type === 'missing_lines') }
  }

  it('are counted, and the transcript stays as the AI wrote it', async () => {
    const got = await correct((l, i) => (i === 7 ? null : i === 8 ? '«9» [omitted]' : l))
    expect(got.lines).toEqual(said.flatMap((l, i) => (i === 7 ? [] : i === 8 ? '[PC-Alpha (Player 1)] [omitted]' : l.replaceAll('Karl', 'Kaal'))))
    expect(got.missing).toEqual([{ type: 'missing_lines', phase: 'phase1_ground', count: 2 }])
  })

  it('are not told of when there are none', async () => {
    expect(await correct((l) => l)).toEqual({ lines: said.map((l) => l.replaceAll('Karl', 'Kaal')), missing: [] })
  })
})
