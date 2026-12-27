/** @vitest-environment jsdom */
//
// "Check questions against the whole session" through the real pipeline; the
// golden harness fakes only the network edge.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorld, defaultFixtures, buildGoldenTranscript, runFullRun, teardownWorld, type GoldenCtx } from './__golden__/harness'

vi.mock('@google/genai', async () => (await import('./__golden__/harness')).genaiMockFactory())
vi.mock('openai', async () => (await import('./__golden__/harness')).openaiMockFactory())

afterEach(() => teardownWorld())

const isCheck = (c: GoldenCtx) => c.full.includes('You are the last reader of a D&D session')
type Draft = { question: string; about?: string; context: string }

/** One run: every audit part raises the same question in its own words. */
async function run(on: boolean, check: (prompt: string) => string = () => '[]', ask = true) {
  const world = await createWorld({ fixtures: { settings: { ...defaultFixtures().settings, wholeSessionQuestions: on } } })
  const calls: GoldenCtx[] = []
  world.rec.hooks.push((ctx) => {
    calls.push(ctx)
    if (isCheck(ctx)) return check(ctx.full)
    if (ctx.phase !== 'phase2') return undefined
    const part = (ctx.chunk?.index ?? 0) + 1
    const draft: Draft = { question: `Who is NPC-Gamma, asked ${part}?`, about: 'NPC-Gamma', context: `heard in part ${part}` }
    return JSON.stringify([...(ask ? [draft] : []), { scene: `The scene of part ${part}.` }])
  })
  const result = await runFullRun(world, { provider: 'claudeCode', transcript: buildGoldenTranscript(120_000) })
  teardownWorld()
  return { calls, result, audits: calls.filter((c) => c.phase === 'phase2'), checks: calls.filter(isCheck) }
}

describe('check questions against the whole session', () => {
  it('sends nothing new when off', async () => {
    const { audits, checks, result } = await run(false)
    expect(audits.length).toBeGreaterThan(1)
    expect(checks).toHaveLength(0)
    for (const { full } of audits) expect(full).not.toMatch(/"scene"|"about"/)
    expect(result.questions).toHaveLength(audits.length)
    for (const q of result.questions) expect(Object.keys(q)).toEqual(['id', 'question', 'context'])
  }, 120_000)

  it('asks once, from one request that holds every part’s note and what the others say', async () => {
    const { audits, checks, calls, result } = await run(true, (prompt) =>
      JSON.stringify([
        { ask: [...prompt.matchAll(/^## (D\d+) /gm)].map((m) => m[1]), moment: 'At the gate of Place-Delta.', question: 'Who is NPC-Gamma?', why: 'The wrong name.' },
      ]),
    )
    expect(audits.length).toBeGreaterThan(1)
    expect(checks).toHaveLength(1)
    audits.forEach((_, i) => {
      expect(checks[0].full).toContain(`Part ${i + 1}: The scene of part ${i + 1}.`)
      expect(checks[0].full).toContain(`Question: Who is NPC-Gamma, asked ${i + 1}?`)
    })
    expect(checks[0].full).toMatch(/says about "NPC-Gamma":\n\(part \d+\) /)
    expect(result.questions).toEqual([
      { id: 'q-1-1', question: 'Who is NPC-Gamma?', context: 'heard in part 1', moment: 'At the gate of Place-Delta.', why: 'The wrong name.' },
    ])
    // The chronicle reads the answer with the moment it belongs to.
    expect(calls.find((c) => c.phase === 'phase3')!.full).toContain('Q: At the gate of Place-Delta. Who is NPC-Gamma?\nA: ')
  }, 120_000)

  it('asks every question as it was when the last request is refused', async () => {
    const { audits, result } = await run(true, () => "I can't help with that.")
    expect(result.questions.map((q: Draft) => q.question)).toEqual(audits.map((_, i) => `Who is NPC-Gamma, asked ${i + 1}?`))
    expect(result.questions[0]).not.toHaveProperty('about')
  }, 120_000)

  it('makes no last request when there is nothing to ask', async () => {
    const { checks, result } = await run(true, undefined, false)
    expect(checks).toHaveLength(0)
    expect(result.questions).toEqual([])
  }, 120_000)
})
