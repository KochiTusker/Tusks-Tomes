/** @vitest-environment jsdom */
//
// "Keep a session ledger" (pipeline goal G5) through the real pipeline; the
// golden harness fakes only the network edge. These pin what makes it safe:
// off, nothing changes; on, the audit asks listener's questions, each
// chronicle part carries the ledger and keeps its "where we are" note out of
// the chronicle, the answers' sources are counted, and a planted misheard
// name in a note is not carried into the next part.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { WHERE_WE_ARE_MARKER } from '@shared/contracts/sessionLedger'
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

// A town the lore knows, for the planted misheard name.
const ALIAS_INDEX = {
  ...ALIAS_INDEX_FIXTURE,
  byEntity: {
    ...ALIAS_INDEX_FIXTURE.byEntity,
    Silverbrook: { name: 'Silverbrook', type: 'location', aliases: [], affiliations: [], section: 'Silverbrook', file: 'Towns.md' },
  },
}
const TRANSCRIPT = buildGoldenTranscript()

afterEach(() => teardownWorld())

async function run(on: boolean, plant = false) {
  const world = await createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      aliasIndex: ALIAS_INDEX,
      settings: { ...defaultFixtures().settings, sessionLedger: on },
    },
  })
  const calls: GoldenCtx[] = []
  world.rec.hooks.push((ctx) => {
    calls.push(ctx)
    // The first chronicle part's note names a town that is not in the lore
    // but sounds like one that is: the error the ledger must not carry.
    if (plant && ctx.phase === 'phase3' && (ctx.chunk?.index ?? 0) === 0) {
      return `${'The party rode out from the gate and the road was long and quiet under the grey sky. '.repeat(12)}\n${WHERE_WE_ARE_MARKER}\nOn the road to Silverbrooke.\nThe gate is behind them.`
    }
    return undefined
  })
  const result = await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
  teardownWorld()
  return { calls, result }
}

describe('keep a session ledger', () => {
  it('changes nothing when off, and only the audit and chronicle prompts when on', async () => {
    const off = await run(false)
    const on = await run(true)
    const prompts = (r: typeof off, phase: string) => r.calls.filter((c) => c.phase === phase).map((c) => c.full)
    // Grounding reads exactly what it did.
    expect(prompts(on, 'phase1')).toEqual(prompts(off, 'phase1'))
    for (const p of prompts(off, 'phase2')) expect(p).not.toContain('"listener"')
    for (const p of prompts(on, 'phase2')) expect(p).toContain("# LISTENER'S QUESTIONS")
    for (const p of prompts(off, 'phase3')) expect(p).not.toContain('SESSION LEDGER')

    const chronicleOn = on.calls.filter((c) => c.phase === 'phase3')
    expect(chronicleOn.length).toBeGreaterThan(1)
    // The ledger rides with each part; the cacheable part is the same as off.
    const offFirst = off.calls.find((c) => c.phase === 'phase3')!
    for (const c of chronicleOn) {
      expect(c.user).toContain('# SESSION LEDGER')
      const stable = (full: string) => full.slice(0, full.indexOf('# DM CLARIFICATIONS'))
      expect(stable(c.full)).toBe(stable(offFirst.full))
    }
    // Part 2 carries part 1's note; the chronicle never does.
    expect(chronicleOn[1].user).toContain('- Part 1, where we are: The party is at Place-Delta')
    expect(on.result.chronicle).not.toContain(WHERE_WE_ARE_MARKER)
    expect(on.result.chronicle).not.toContain('where we are')

    // The sources of the listener's answers are recorded.
    const ledger = on.result.events.find((e: { type: string }) => e.type === 'session_ledger')
    expect(ledger.asked).toBeGreaterThan(0)
    const found = Object.values(ledger.bySource as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(found).toBeGreaterThan(0)
    expect(ledger.notes).toBe(chronicleOn.length)
    expect(off.result.events.some((e: { type: string }) => e.type === 'session_ledger')).toBe(false)
  }, 120_000)

  it('drops a planted misheard name from the ledger, so part 2 never sees it', async () => {
    const { calls, result } = await run(true, true)
    const chronicle = calls.filter((c) => c.phase === 'phase3')
    expect(chronicle[1].user).toContain('# SESSION LEDGER')
    expect(chronicle[1].user).not.toContain('Silverbrooke')
    expect(chronicle[1].user).not.toContain('Part 1, where we are')
    expect(result.chronicle).not.toContain('Silverbrooke')
    expect(result.events.find((e: { type: string }) => e.type === 'session_ledger').unsafeDropped).toBe(1)
  }, 120_000)
})
