/** @vitest-environment jsdom */
//
// "Cache the lore on Claude Code" (pipeline goal G3) through the real
// pipeline; the golden harness fakes only the network edge. The tokens it
// saves are measured by `npm run bench`; these pin the rule that makes it safe
// to turn on: the model reads exactly the same words in the same order, only
// split into a system part and a message, and with it off nothing changes.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GLOSSARY_FIXTURE,
  buildGoldenTranscript,
  createWorld,
  defaultFixtures,
  runFullRun,
  teardownWorld,
} from './__golden__/harness'

vi.mock('@google/genai', async () => (await import('./__golden__/harness')).genaiMockFactory())
vi.mock('openai', async () => (await import('./__golden__/harness')).openaiMockFactory())

const TRANSCRIPT = buildGoldenTranscript()

afterEach(() => teardownWorld())

type Body = { model: string; prompt: string; system?: string; maxOutputTokens: number }

/** Every Claude Code request body a full run sends, in order. */
async function claudeCodeBodies(on: boolean): Promise<Body[]> {
  const world = await createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      settings: { ...defaultFixtures().settings, claudeCodeCacheLore: on },
    },
  })
  await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
  const bodies = world.rec.requests
    .filter((r) => r.via === 'fetch POST /api/claude-code/generate')
    .map((r) => r.request as Body)
  teardownWorld()
  return bodies
}

describe('cache the lore on Claude Code', () => {
  it('sends the same words in the same order, only split', async () => {
    const off = await claudeCodeBodies(false)
    const on = await claudeCodeBodies(true)
    expect(on.length).toBe(off.length)
    expect(off.length).toBeGreaterThan(5)
    for (let i = 0; i < off.length; i++) {
      // Off: today's one-piece body, no system part.
      expect(Object.keys(off[i])).toEqual(['model', 'prompt', 'maxOutputTokens'])
      const joined = on[i].system === undefined ? on[i].prompt : `${on[i].system}\n\n${on[i].prompt}`
      expect(joined).toBe(off[i].prompt)
      expect(on[i].model).toBe(off[i].model)
      expect(on[i].maxOutputTokens).toBe(off[i].maxOutputTokens)
    }
  }, 120_000)

  it('puts the lore in the system part and keeps each chunk out of it', async () => {
    const on = await claudeCodeBodies(true)
    // Grounding and the chronicle carry the knowledge base in their stable
    // part; that part is the same for every chunk of the phase.
    const ground = on.filter((b) => /# RAW TRANSCRIPT CHUNK \d+ of \d+/.test(b.prompt))
    expect(ground.length).toBeGreaterThan(1)
    const systems = new Set(ground.map((b) => b.system))
    expect(systems.size).toBe(1)
    const [system] = [...systems]
    expect(system).toContain('Knowledge Base')
    expect(system).not.toMatch(/# RAW TRANSCRIPT CHUNK/)
  }, 120_000)
})
