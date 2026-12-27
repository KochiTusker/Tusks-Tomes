/** @vitest-environment jsdom */
//
// "Skip unchanged chunks" through the real pipeline (the golden harness fakes
// only the network edge and keeps saved replies in memory). The numbers it
// saves are measured by `npm run bench`; these pin the rules: off means no
// saved-reply traffic at all, a refused chunk is never saved, and a store that
// fails only means the model is asked.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GLOSSARY_FIXTURE,
  GOLDEN_REFUSAL,
  buildGoldenTranscript,
  createWorld,
  defaultFixtures,
  label,
  runFullRun,
  teardownWorld,
  type World,
} from './__golden__/harness'
import { findSavedReply, isReusableReply, keyForRequest, saveReply } from '@shared/engine/pipeline/chunkReuse'

vi.mock('@google/genai', async () => (await import('./__golden__/harness')).genaiMockFactory())
vi.mock('openai', async () => (await import('./__golden__/harness')).openaiMockFactory())

const TRANSCRIPT = buildGoldenTranscript()

afterEach(() => teardownWorld())

function reuseWorld(on: boolean) {
  return createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      settings: { ...defaultFixtures().settings, reuseChunkReplies: on },
    },
  })
}

/** Every model call's label ("phase3 2/2"), in order. */
function countCalls(world: World): string[] {
  const calls: string[] = []
  world.rec.hooks.push((ctx) => {
    calls.push(label(ctx))
    return undefined
  })
  return calls
}

const replyTraffic = (world: World) =>
  Object.keys(world.rec.fetchCounts).filter((k) => k.includes('/api/chunk-replies'))

describe('skip unchanged chunks', () => {
  it('off: no saved reply is looked up or written', async () => {
    const world = await reuseWorld(false)
    await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    expect(replyTraffic(world)).toEqual([])
  }, 120_000)

  it('on: a saved reply that leaves some of its part out is asked for again', async () => {
    const world = await reuseWorld(true)
    await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    const saved = world.fx.chunkReplies
    const [key, whole] = [...saved].find(([, text]) => text.split('\n').length > 20 && !text.trim().startsWith('{') && !text.trim().startsWith('['))!
    saved.set(key, whole.slice(0, whole.length / 3))
    const calls = countCalls(world)
    await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    expect(calls.filter((c) => c !== 'unknown')).toEqual(['phase1 1/2'])
    expect(saved.get(key)).toBe(whole)
  }, 120_000)

  it('on: a refused chunk is not saved, so the next run asks for it again', async () => {
    const world = await reuseWorld(true)
    // The first run's second chronicle chunk is refused (failsafe off, so it
    // stays refused and is marked in the prose).
    let refuse = true
    world.rec.hooks.push((ctx) =>
      refuse && ctx.via === 'claudeCode' && ctx.phase === 'phase3' && ctx.chunk?.index === 1 ? GOLDEN_REFUSAL : undefined,
    )
    const first = await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    expect(first.events.some((e) => e.type === 'auto_fallback' && e.reason === 'claude_refusal')).toBe(true)

    refuse = false
    const calls = countCalls(world)
    const second = await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    // Only the refused chunk, and the phases that read the chronicle it
    // changes (extras of that chunk and the curation, condense), go out again.
    expect(calls).toContain('phase3 2/2')
    expect(calls).not.toContain('phase3 1/2')
    expect(calls.some((c) => c.startsWith('phase1') || c.startsWith('phase2'))).toBe(false)
    expect(second.events.some((e) => e.type === 'auto_fallback')).toBe(false)
    expect(second.chronicle).not.toContain(GOLDEN_REFUSAL)
  }, 120_000)

  it('a store that cannot be reached means "ask the model", never a failed run', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await findSavedReply('a'.repeat(64))).toBeNull()
    await expect(saveReply('a'.repeat(64), 'text')).resolves.toBeUndefined()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 500 })))
    expect(await findSavedReply('a'.repeat(64))).toBeNull()
    vi.unstubAllGlobals()
  })

  it('tells two local runners apart by their address', () => {
    const req = { systemPrompt: '', userPrompt: 'chunk', model: 'model-alpha', maxOutputTokens: 100 }
    const local = (baseUrl: string) => ({ name: 'local', baseUrl }) as never
    expect(keyForRequest(local('http://localhost:11434'), req)).not.toBe(keyForRequest(local('http://localhost:1234'), req))
  })

  it('keeps only replies that are usable: JSON that parses, and no refusal from any connection', () => {
    const req = { systemPrompt: '', userPrompt: 'x'.repeat(5000), model: 'm', maxOutputTokens: 100 }
    expect(isReusableReply('[{"q":"Who?"}]', req, '[')).toBe(true)
    expect(isReusableReply('[]', req, '[')).toBe(true)
    expect(isReusableReply('[{"q": "Who?"', req, '[')).toBe(false)
    expect(isReusableReply(GOLDEN_REFUSAL, req)).toBe(false)
    expect(isReusableReply('A long enough chronicle passage. '.repeat(10), req)).toBe(true)
  })
})
