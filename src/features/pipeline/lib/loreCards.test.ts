/** @vitest-environment jsdom */
//
// "Send lore as cards" (pipeline goal G4) through the real pipeline; the
// golden harness fakes only the network edge. The tokens it saves are
// measured by `npm run bench`; these pin what makes it safe: off, nothing
// changes; on, only the chronicle's lore changes (each chunk gets the cards of
// who and what it names, never the whole lore), and a name the lore lacks
// that sounds like one it has reaches the DM as a question.

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALIAS_INDEX_FIXTURE,
  GLOSSARY_FIXTURE,
  buildGoldenTranscript,
  createWorld,
  defaultFixtures,
  runFullRun,
  teardownWorld,
  type GoldenCtx,
} from './__golden__/harness'

vi.mock('@google/genai', async () => (await import('./__golden__/harness')).genaiMockFactory())
vi.mock('openai', async () => (await import('./__golden__/harness')).openaiMockFactory())

// A town the lore knows, misheard once in the session: the guard's case.
const ALIAS_INDEX = {
  ...ALIAS_INDEX_FIXTURE,
  byEntity: {
    ...ALIAS_INDEX_FIXTURE.byEntity,
    Silverbrook: { name: 'Silverbrook', type: 'location', aliases: [], affiliations: [], section: 'Silverbrook', file: 'Towns.md' },
  },
}
const TRANSCRIPT = buildGoldenTranscript()
const MISHEARD = `${TRANSCRIPT}\n[DM (DM)] At dawn the road turns toward Silverbrooke.`

afterEach(() => teardownWorld())

async function run(on: boolean, transcript = TRANSCRIPT) {
  const world = await createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      aliasIndex: ALIAS_INDEX,
      settings: { ...defaultFixtures().settings, loreCards: on },
    },
  })
  const calls: GoldenCtx[] = []
  world.rec.hooks.push((ctx) => {
    calls.push(ctx)
    return undefined
  })
  const result = await runFullRun(world, { provider: 'claudeCode', transcript })
  teardownWorld()
  return { calls, result }
}

describe('send lore as cards', () => {
  it('leaves grounding and the audit alone and gives each chunk its own cards instead of the whole lore', async () => {
    const off = await run(false)
    const on = await run(true)
    // Grounding and the audit read exactly what they did. (Extras and
    // condense read the chronicle, whose text the stand-in model words from
    // its prompt, so they differ downstream of it by construction.)
    const before = (r: typeof off) => r.calls.filter((c) => c.phase === 'phase1' || c.phase === 'phase2').map((c) => c.full)
    expect(before(on).length).toBeGreaterThan(1)
    expect(before(on)).toEqual(before(off))

    const chronicleOff = off.calls.filter((c) => c.phase === 'phase3')
    const chronicleOn = on.calls.filter((c) => c.phase === 'phase3')
    expect(chronicleOn.length).toBe(chronicleOff.length)
    expect(chronicleOn.length).toBeGreaterThan(1)
    for (const c of chronicleOff) expect(c.full).not.toContain('LORE CARDS')
    for (const c of chronicleOn) {
      // The whole compendium is gone; the cards of what this chunk names arrive.
      expect(c.full).not.toContain('known to carry Item-Sigma on patrol')
      expect(c.full).not.toContain('Quillfen')
      expect(c.user).toContain('# LORE CARDS FOR THIS PART')
      expect(c.user).toContain('- NPC-Gamma (character; they/them): Gatekeeper of Place-Delta. Also called: Gamma the Grey.')
      expect(c.user).toContain('- NPC-Gamma, affiliation: Place-Delta')
      expect(c.full.length).toBeLessThan(chronicleOff[chronicleOn.indexOf(c)].full.length)
    }
  }, 120_000)

  it('asks the DM about a name the lore lacks that sounds like one it has', async () => {
    const off = await run(false, MISHEARD)
    const on = await run(true, MISHEARD)
    const guard = on.result.questions.filter((q) => q.id.startsWith('name-guard-'))
    expect(guard.map((q) => q.question)).toEqual([
      'The transcript names "Silverbrooke", which is not in your lore. Did they mean Silverbrook? If so, answer with the right name; if "Silverbrooke" is someone new, say who they are.',
    ])
    expect(on.result.questions.length).toBe(off.result.questions.length + 1)
  }, 120_000)
})
