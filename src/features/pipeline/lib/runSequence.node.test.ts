// The run sequence with no page: shared/engine/pipeline/runSequence.ts driven
// on plain Node by the smallest host there can be, a saved state in memory and
// a list of events. A server host is this with a folder instead.
//
// Every request it sends an AI, through the real SDKs, must be the one the
// parity goldens recorded in ./__golden__/wire/ (nothing is recorded here),
// both straight through and when it is stopped part-way and resumed.
import { readFileSync } from 'node:fs'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_OUTPUTS, drive, eventCollector, goldenKb, teardownWorld, type World, type RunConfig, type RunResult } from './__golden__/harness'
import { MemoryStorage } from './__golden__/memoryStorage'
import { WIRE_SCENARIOS, runWireScenario, sharedRecording } from './__golden__/wire'
import type { PipelineEvent } from '@shared/engine/pipeline/pipeline'
import type { RunHost, RunRecord } from '@shared/engine/pipeline/runSequence'
import type { DMAnswers, RefinementState } from '@shared/engine/pipeline/types'

vi.mock('@google/genai', async () => await import('@google/genai/node'))
vi.mock('@shared/engine/pipeline/exampleNames', async () => (await import('./__golden__/harness')).exampleNamesMockFactory())

beforeAll(() => {
  Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true })
})

afterEach(() => teardownWorld())

/** A run's saved state, kept in memory. */
function memoryRecord(world: World): { state: RefinementState; record: RunRecord; onEvent: (e: PipelineEvent) => void } {
  const state: RefinementState = { ...world.mods.types.initialRefinementState }
  const set = (patch: Partial<RefinementState>) => void Object.assign(state, patch)
  return {
    state,
    record: {
      reset: () => set(world.mods.types.initialRefinementState),
      startFrom: (rawTranscript, played) => set({ rawTranscript, played, runPlayed: played }),
      setIdentity: (identity) => set({ ...identity, ownIdentity: true }),
      completePhase1: (groundedTranscript) => set({ groundedTranscript, partialOutput: '' }),
      completePhase2: ({ questions, ...rest }) => set({ ...rest, dmQuestions: questions, partialOutput: '' }),
      completePhase3: (chronicle) => set({ chronicle, partialOutput: '' }),
      completePhase4: (extras) => set({ extras, partialOutput: '' }),
      completePhase6: (condensed) => set({ condensed, partialOutput: '' }),
      markRunComplete: () => set({ status: 'done' }),
    },
    onEvent: (e) => {
      if (e.type === 'phase_start') set({ currentPhase: e.phase, currentChunkIndex: e.startChunkIndex ?? 0, totalChunks: e.totalChunks })
      if (e.type === 'chunk_done') set({ currentChunkIndex: e.index + 1, partialOutput: e.partial })
    },
  }
}

/** A whole run through the sequence, optionally stopped after the first chunk
 *  of a phase and carried on from the checkpoint. */
const sequence = (stopIn?: 'phase1_ground' | 'phase3_chronicle' | 'phase4_extras') =>
  async (world: World, cfg: RunConfig): Promise<RunResult> => {
    const { mods } = world
    const seq = mods.runSequence
    const { state, record, onEvent } = memoryRecord(world)
    const events = eventCollector()
    const run = seq.newActiveRun()
    let stopped = false
    const outputs = cfg.outputs ?? DEFAULT_OUTPUTS
    const campaign = 'Golden Campaign'
    const sessionNumber = 7

    const host = async (): Promise<RunHost> => {
      const personas = await mods.personas.getPersonas()
      const stop = new AbortController()
      // Asked again, the user has since dropped their persona: a stretch of
      // steps must keep the voice it began with.
      let asked = 0
      return {
        run,
        record,
        notify: () => {},
        kb: goldenKb(),
        personas: () => (asked++ ? { selectedId: null, personas: [] } : personas),
        callbacks: {
          signal: stop.signal,
          onEvent: (e) => {
            onEvent(e)
            events.onEvent(e)
            if (e.type === 'chunk_done' && e.phase === stopIn && !stopped) {
              stopped = true
              stop.abort()
            }
          },
        },
      }
    }

    /** Run some steps; if they are stopped, save and resume as a host would. */
    const carry = async (steps: (h: RunHost) => Promise<unknown>) => {
      const routing = await mods.routing.getRouting()
      try {
        await steps(await host())
      } catch (err) {
        if ((err as Error).name !== 'AbortError') throw err
        const checkpoint = JSON.parse(JSON.stringify(mods.buildCheckpoint.buildCheckpoint({
          snapshot: { state, campaign: state.campaign, sessionNumber: state.sessionNumber },
          runId: 'run-stopped',
          routing,
          pausedReason: 'user',
          phaseNumeric: Number(state.currentPhase!.charAt(5)) as 1 | 3 | 4,
          safetyMultiplier: 1,
          inputSnapshot: run.inputSnapshot,
        })))
        seq.takeUpPausedRun(run, checkpoint)
        const again = await host()
        const sessions = await seq.sessionsForResume(again, checkpoint)
        await seq.resumeRun(again, checkpoint, mods.resumeFlow.planResumeAction(checkpoint), sessions!)
      }
    }

    const flow = async () => {
      await mods.providers.ensureProvidersInitialized()
      run.session = await mods.sessions.buildSession(cfg.provider, { geminiTier: cfg.geminiTier })
      await carry((h) => seq.groundAndAudit(h, { rawTranscript: cfg.transcript, campaign, sessionNumber }))
      const dmAnswers: DMAnswers = {}
      state.dmQuestions.slice(0, 2).forEach((q, i) => {
        dmAnswers[q.id] = `Golden answer ${i + 1} for ${q.id}.`
      })
      state.dmAnswers = dmAnswers
      state.outputSelection = outputs
      await carry((h) => seq.writeChosenOutputs(h, state, outputs))
    }
    await drive(flow())
    if (stopIn && !stopped) throw new Error(`${stopIn} was never stopped`)
    expect(state.status).toBe('done')
    return {
      session: run.session,
      rawUsed: state.rawTranscript,
      grounded: state.groundedTranscript,
      questions: state.dmQuestions,
      dmAnswers: state.dmAnswers,
      chronicle: '',
      polished: state.chronicle,
      extras: state.extras,
      condensed: state.condensed,
      events: events.events,
      phaseEventCounts: {},
    }
  }

type Recording = { outputs: Record<string, string>; calls: Array<{ n?: number; method: string; url: string }> }

/** The requests that reach an AI. The app's own reads and saves come in the
 *  order the page makes them, which the parity driver does not copy. */
const aiCalls = (r: Recording) =>
  r.calls.filter((c) => c.method === 'POST').map(({ n: _n, ...call }) => call)

async function compare(name: string, runAll: ReturnType<typeof sequence>) {
  const recorded = JSON.parse(
    readFileSync(new URL(`./__golden__/wire/${name}.json`, import.meta.url), 'utf8'),
  ) as Recording
  const got = JSON.parse(sharedRecording(await runWireScenario(name, runAll))) as Recording
  return { recorded, got }
}

const FINAL = ['grounded', 'questions', 'polished', 'extras', 'condensed']
const finals = (r: Recording) => Object.fromEntries(FINAL.map((k) => [k, r.outputs[k]]))

describe('the run sequence with no page', () => {
  it.each(Object.keys(WIRE_SCENARIOS))('%s: a full run sends the recorded AI requests', async (name) => {
    const { recorded, got } = await compare(name, sequence())
    expect(aiCalls(got)).toEqual(aiCalls(recorded))
    expect(finals(got)).toEqual(finals(recorded))
    expect(got.outputs.events).toBe(recorded.outputs.events)
  }, 120_000)

  it.each(['phase1_ground', 'phase3_chronicle', 'phase4_extras'] as const)(
    'stopped in %s and resumed: every request once, none changed',
    async (phase) => {
      const { recorded, got } = await compare('openrouter', sequence(phase))
      expect(aiCalls(got)).toEqual(aiCalls(recorded))
      expect(finals(got)).toEqual(finals(recorded))
    },
    120_000,
  )
})
