/** @vitest-environment jsdom */
//
// "Carry the ledger to the next session" (pipeline goal G7) through the real
// pipeline; the golden harness fakes only the network edge, and serves the
// seed with the server's own pure choice (chooseLedgerSeed). These pin: off
// or nothing to carry, the prompts are unchanged; the first time, one starter
// call turns the session before's condensed chronicle into a saved starter;
// the next session starts from the saved ledger with no call; a re-run starts
// from the session before (never its own) and replaces what it saved; a
// misheard name in a carried line is not carried.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SavedLedger } from '@shared/contracts/savedLedgers'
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

const ALIAS_INDEX = {
  ...ALIAS_INDEX_FIXTURE,
  byEntity: {
    ...ALIAS_INDEX_FIXTURE.byEntity,
    Silverbrook: { name: 'Silverbrook', type: 'location', aliases: [], affiliations: [], section: 'Silverbrook', file: 'Towns.md' },
  },
}
const TRANSCRIPT = buildGoldenTranscript()
// Session 6's condensed chronicle, with one misheard town in it.
const SESSION_6 = {
  campaign: 'Golden Campaign',
  sessionNumber: 6,
  condensed: {
    narrative: 'The party left Place-Delta with Item-Epsilon. NPC-Gamma warned them about the road.',
    bulletPoints: ['NPC-Gamma warned them.', 'They rested at Silverbrooke.'],
  },
}

afterEach(() => teardownWorld())

type Store = { sessionLedgers: Map<string, SavedLedger>; library: Array<typeof SESSION_6> }

async function run(opts: { carry: boolean; ledger?: boolean; session?: number; store: Store }) {
  const world = await createWorld({
    fixtures: {
      glossary: GLOSSARY_FIXTURE,
      aliasIndex: ALIAS_INDEX,
      settings: { ...defaultFixtures().settings, sessionLedger: opts.ledger ?? true, carryLedger: opts.carry },
      ...opts.store,
    },
  })
  const calls: GoldenCtx[] = []
  world.rec.hooks.push((ctx) => {
    calls.push(ctx)
    return undefined
  })
  const result = await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT, sessionNumber: opts.session ?? 7 })
  const ledgerWrites = world.rec.writes.filter((w: { path: string }) => w.path === '/api/session-ledgers')
  teardownWorld()
  const starterCalls = calls.filter((c) => c.full.includes('preparing a ledger for the chronicler'))
  const chronicle = calls.filter((c) => c.phase === 'phase3' && !c.full.includes('preparing a ledger'))
  const event = result.events.find((e: { type: string }) => e.type === 'session_ledger')
  return { calls, starterCalls, chronicle, event, ledgerWrites, result }
}

const fresh = (): Store => ({ sessionLedgers: new Map(), library: [] })
const userPrompts = (r: Awaited<ReturnType<typeof run>>) => r.calls.map((c) => c.full)

describe('carry the ledger to the next session', () => {
  it('changes nothing when off, when the ledger is off, or when there is nothing to carry', async () => {
    const off = await run({ carry: false, store: { ...fresh(), library: [SESSION_6] } })
    expect(off.starterCalls).toHaveLength(0)
    expect(off.ledgerWrites).toHaveLength(0)

    // Nothing earlier for this campaign: the same prompts as off; only the save is new.
    const nothing = await run({ carry: true, store: fresh() })
    expect(userPrompts(nothing)).toEqual(userPrompts(off))
    expect(nothing.ledgerWrites).toHaveLength(1)
    expect(nothing.event.carried).toBeUndefined()

    // The ledger off: carrying does nothing at all.
    const ledgerOff = await run({ carry: true, ledger: false, store: { ...fresh(), library: [SESSION_6] } })
    expect(ledgerOff.starterCalls).toHaveLength(0)
    expect(ledgerOff.ledgerWrites).toHaveLength(0)
  }, 180_000)

  it('builds a starter once, then carries saved ledgers one session at a time', async () => {
    const store: Store = { sessionLedgers: new Map(), library: [SESSION_6] }

    // Session 7, first time: one starter call from session 6's condensed chronicle.
    const s7 = await run({ carry: true, store })
    expect(s7.starterCalls).toHaveLength(1)
    expect(store.sessionLedgers.get('golden campaign|6')).toMatchObject({ kind: 'starter' })
    const first = s7.chronicle[0].user
    expect(first).toContain('- Last session (Session 6): NPC-Gamma warned them. (as of last session)')
    // The misheard town is in the starter but not carried.
    expect(store.sessionLedgers.get('golden campaign|6')!.lines.join(' ')).toContain('Silverbrooke')
    expect(first).not.toContain('Silverbrooke')
    expect(s7.event.carried).toMatchObject({ kind: 'starter', fromSession: 6, dropped: 1 })
    expect(s7.event.saved).toBe(true)
    // Session 7 saves only what it settled itself.
    const saved7 = store.sessionLedgers.get('golden campaign|7')!
    expect(saved7.kind).toBe('run')
    expect(saved7.lines.length).toBeGreaterThan(0)
    expect(saved7.lines.join(' ')).not.toContain('Last session')

    // Session 8: starts from session 7's saved ledger, no call, nothing from session 6.
    const s8 = await run({ carry: true, session: 8, store })
    expect(s8.starterCalls).toHaveLength(0)
    expect(s8.chronicle[0].user).toContain('- Last session (Session 7): Part 1, where we are')
    expect(s8.chronicle[0].user).not.toContain('Session 6')
    expect(s8.event.carried).toMatchObject({ kind: 'saved', fromSession: 7 })

    // A re-run of session 7 starts from session 6 again (no call) and replaces session 7's ledger.
    store.sessionLedgers.set('golden campaign|7', { ...saved7, lines: ['Stale line from an earlier run.'] })
    const again = await run({ carry: true, store })
    expect(again.starterCalls).toHaveLength(0)
    expect(again.chronicle[0].user).toContain('Last session (Session 6)')
    expect(again.chronicle[0].user).not.toContain('Stale line')
    expect(store.sessionLedgers.get('golden campaign|7')!.lines).toEqual(saved7.lines)
  }, 240_000)

  it('uses the catch-up points as they are when the starter call gives nothing usable', async () => {
    const store: Store = { sessionLedgers: new Map(), library: [SESSION_6] }
    const world = await createWorld({
      fixtures: {
        glossary: GLOSSARY_FIXTURE,
        aliasIndex: ALIAS_INDEX,
        settings: { ...defaultFixtures().settings, sessionLedger: true, carryLedger: true },
        ...store,
      },
    })
    const calls: GoldenCtx[] = []
    world.rec.hooks.push((ctx) => {
      calls.push(ctx)
      return ctx.full.includes('preparing a ledger for the chronicler') ? 'I cannot help with that.' : undefined
    })
    const result = await runFullRun(world, { provider: 'claudeCode', transcript: TRANSCRIPT })
    const first = calls.find((c) => c.phase === 'phase3' && !c.full.includes('preparing a ledger'))!
    expect(first.user).toContain('- Last session (Session 6): NPC-Gamma warned them.')
    expect(first.user).not.toContain('Silverbrooke')
    // Not kept as a starter, so a later run tries the call again.
    expect(store.sessionLedgers.has('golden campaign|6')).toBe(false)
    expect(result.events.find((e: { type: string }) => e.type === 'session_ledger').carried).toMatchObject({ kind: 'brief' })
  }, 120_000)
})
