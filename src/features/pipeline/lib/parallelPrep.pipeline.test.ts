/** @vitest-environment jsdom */
//
// "Run prep steps side by side" through the real pipeline (the golden harness
// fakes only the network edge, on a fake clock where each reply takes time).
// Pins the done-when test of pipeline goal G6: on, the prep phases overlap
// and the run finishes sooner with the same words sent and the same result;
// a stubbed 429 drops that phase to one at a time with nothing lost.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GLOSSARY_FIXTURE,
  buildGoldenTranscript,
  createWorld,
  defaultFixtures,
  label,
  runFullRun,
  teardownWorld,
  type RunConfig,
} from './__golden__/harness'

vi.mock('@google/genai', async () => (await import('./__golden__/harness')).genaiMockFactory())
vi.mock('openai', async () => (await import('./__golden__/harness')).openaiMockFactory())

const TRANSCRIPT = buildGoldenTranscript()

afterEach(() => teardownWorld())

/** `turnAway`: what the plan's CLI says instead of answering this request. */
async function run(
  on: boolean,
  provider: Omit<RunConfig, 'transcript'>,
  hook?: (l: string) => string | undefined,
  turnAway?: (body: { prompt: string }) => string | undefined,
) {
  const world = await createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      settings: { ...defaultFixtures().settings, parallelPrep: on },
    },
  })
  world.rec.latencyMs = () => 4_000
  const prompts: string[] = []
  world.rec.hooks.push((ctx) => {
    prompts.push(`${label(ctx)}\n${ctx.full}`)
    return hook?.(label(ctx))
  })
  const calls = { now: 0, most: 0 }
  const answer = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (!/claude-code\/generate|codex\/generate/.test(String(url))) return answer(url, init)
    const said = turnAway?.(JSON.parse(String(init?.body)))
    if (said) return new Response(JSON.stringify({ error: `${url.includes('codex') ? 'Codex' : 'Claude Code'} usage limit reached: ${said}`, code: 'usage_limit', resetsAt: null }), { status: 429 })
    calls.now += 1
    calls.most = Math.max(calls.most, calls.now)
    try {
      return await answer(url, init)
    } finally {
      calls.now -= 1
    }
  })
  const started = Date.now()
  const result = await runFullRun(world, { ...provider, transcript: TRANSCRIPT })
  return { result, wallMs: Date.now() - started, prompts, mostAtOnce: calls.most }
}

describe('run prep steps side by side', () => {
  it.each([
    ['Claude Code', { provider: 'claudeCode' }],
    ['Gemini (paid key)', { provider: 'gemini', geminiTier: 'paid' }],
  ] as const)('%s: same prompts and result, sooner', async (_name, provider) => {
    const off = await run(false, provider)
    teardownWorld()
    const on = await run(true, provider)
    expect([...on.prompts].sort()).toEqual([...off.prompts].sort())
    expect(on.result.grounded).toBe(off.result.grounded)
    expect(on.result.chronicle).toBe(off.result.chronicle)
    expect(on.result.questions).toEqual(off.result.questions)
    expect(on.result.extras).toEqual(off.result.extras)
    expect(on.result.condensed).toEqual(off.result.condensed)
    expect(on.wallMs).toBeLessThan(off.wallMs)
  }, 120_000)

  it('a stubbed 429 drops grounding to one at a time, and nothing is lost', async () => {
    const clean = await run(true, { provider: 'gemini', geminiTier: 'paid' })
    teardownWorld()
    let turnedAway = false
    const limited = await run(true, { provider: 'gemini', geminiTier: 'paid' }, (l) => {
      if (l.startsWith('phase1 2/') && !turnedAway) {
        turnedAway = true
        throw Object.assign(new Error('429 RESOURCE_EXHAUSTED: rate limit'), { status: 429 })
      }
      return undefined
    })
    expect(turnedAway).toBe(true)
    expect(limited.result.events.filter((e: { type: string }) => e.type === 'prep_one_at_a_time')).toEqual([
      expect.objectContaining({ phase: 'phase1_ground' }),
    ])
    expect(limited.result.grounded).toBe(clean.result.grounded)
    expect(limited.result.chronicle).toBe(clean.result.chronicle)
    expect(limited.result.condensed).toEqual(clean.result.condensed)
  }, 120_000)

  it('a chunk the provider gives up on after its own retries is sent again, one at a time', async () => {
    const clean = await run(true, { provider: 'openrouter' })
    teardownWorld()
    // OpenRouter retries a 429 itself (MAX_RETRIES = 4), then gives up; the
    // fifth refusal reaches the pool, which sends the chunk once more.
    let refusals = 0
    const limited = await run(true, { provider: 'openrouter' }, (l) => {
      if (l.startsWith('phase1 2/') && refusals < 5) {
        refusals += 1
        throw Object.assign(new Error('429 Too Many Requests'), { status: 429 })
      }
      return undefined
    })
    expect(refusals).toBe(5)
    expect(limited.prompts.filter((p) => p.startsWith('phase1 2/')).length).toBe(6)
    expect(limited.result.events.filter((e: { type: string }) => e.type === 'prep_one_at_a_time')).toHaveLength(1)
    expect(limited.result.grounded).toBe(clean.result.grounded)
    expect(limited.result.chronicle).toBe(clean.result.chronicle)
  }, 120_000)

  it('a free Gemini key goes one at a time with the switch on', async () => {
    const free = { provider: 'gemini', geminiTier: 'free' } as const
    const off = await run(false, free)
    teardownWorld()
    const on = await run(true, free)
    expect(on.prompts).toEqual(off.prompts)
    expect(on.wallMs).toBe(off.wallMs)
  }, 120_000)

  // As Claude Code and Codex word it when requests come too fast.
  const TOO_FAST = "This request would exceed your account's rate limit. Please try again later."
  const isSecondGround = (body: { prompt: string }) => /chunk 2\b/i.test(body.prompt) && /TRANSCRIPT CHUNK|RAW TRANSCRIPT/i.test(body.prompt)

  it.each(['claudeCode', 'codex'] as const)('%s: too fast for the plan waits a minute, then goes one at a time', async (provider) => {
    const clean = await run(true, { provider })
    expect(clean.mostAtOnce).toBeGreaterThan(1)
    teardownWorld()
    let turnedAway = 0
    const limited = await run(true, { provider }, undefined, (body) => (turnedAway === 0 && isSecondGround(body) ? ((turnedAway += 1), TOO_FAST) : undefined))
    expect(turnedAway).toBe(1)
    expect(limited.result.events.filter((e: { type: string }) => e.type === 'prep_one_at_a_time')).toHaveLength(1)
    expect(limited.wallMs - clean.wallMs).toBeGreaterThanOrEqual(50_000)
    expect([...limited.prompts].sort()).toEqual([...clean.prompts].sort())
    expect(limited.result.grounded).toBe(clean.result.grounded)
    expect(limited.result.chronicle).toBe(clean.result.chronicle)
    expect(limited.result.extras).toEqual(clean.result.extras)
  }, 120_000)

  it.each([
    ['too fast twice', TOO_FAST, 2],
    ["a plan's window used up", "You've hit your limit · resets 3:45pm", 1],
    ['a five-hour window used up, in raw JSON', '{"api_error_status":429,"result":"5-hour limit reached · resets 3pm"}', 1],
  ])('Claude Code, %s: the run pauses as it would one at a time', async (_name, said, asked) => {
    let turnedAway = 0
    const limited = run(true, { provider: 'claudeCode' }, undefined, (body) => (isSecondGround(body) ? ((turnedAway += 1), said) : undefined))
    await expect(limited).rejects.toMatchObject({ isDailyQuotaExhaustion: true, quotaProvider: 'claudeCode' })
    expect(turnedAway).toBe(asked)
  }, 120_000)
})
