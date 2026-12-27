/** @vitest-environment jsdom */
//
// What the sequence hands each phase that no request recording shows: Polish
// has no routing of its own, so it must be told which model wrote the chronicle,
// and a resumed run goes by its checkpoint, with nothing asked of the host.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const phases = vi.hoisted(() => ({ write: vi.fn(), polish: vi.fn(), audit: vi.fn(), condense: vi.fn() }))

vi.mock('./pipeline.js', async () => ({
  ...(await vi.importActual<typeof import('./pipeline.js')>('./pipeline.js')),
  runPhase2: phases.audit,
  runPhase3: phases.write,
  runPhase5Polish: phases.polish,
  runPhase6: phases.condense,
}))

import type { ResumeAction } from './resumeFlow.js'
import type { RunCheckpoint } from './runCheckpoint.js'
import { newActiveRun, resumeRun, takeUpPausedRun, writeChosenOutputs, type RunHost } from './runSequence.js'
import { initialRefinementState, type OutputSelection } from './types.js'

const LOCAL = { target: 'local', modelId: 'mistral:latest' }

function host(phase3: object): RunHost {
  const run = newActiveRun()
  run.session = { phases: { phase3, phase6: {} } } as unknown as RunHost['run']['session']
  const record = { completePhase2: vi.fn(), completePhase3: vi.fn(), completePhase6: vi.fn(), markRunComplete: vi.fn() } as unknown as RunHost['record']
  return { run, record, callbacks: { onEvent: () => {} }, notify: () => {}, kb: [], personas: () => ({ selectedId: null, personas: [] }) }
}

const source = { groundedTranscript: 'g', dmQuestions: [], dmAnswers: {}, campaign: '', sessionNumber: 1 }
const onlyChronicle = { chronicle: true, extras: false, condensed: false, condensePercentage: 30 }

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { headers: { 'content-type': 'application/json' } })))
  phases.write.mockReset().mockResolvedValue('Raw prose.')
  phases.polish.mockReset().mockResolvedValue('Polished prose.')
  phases.audit.mockReset().mockResolvedValue({ questions: [{ id: 'q1', question: 'Who?' }], groundedTranscript: 'g' })
  phases.condense.mockReset().mockResolvedValue({ narrative: 'Short.', bulletPoints: [] })
})

describe('Polish runs on the model that wrote the chronicle', () => {
  it('after writing it', async () => {
    await writeChosenOutputs(host({ phaseTarget: LOCAL }), source, onlyChronicle)
    expect(phases.write.mock.calls[0][0].phaseTarget).toEqual(LOCAL)
    expect(phases.polish.mock.calls[0][0]).toMatchObject({ chronicle: 'Raw prose.', phaseTarget: LOCAL })
  })

  it('when only the polish was cut short', async () => {
    await writeChosenOutputs(host({ phaseTarget: LOCAL }), source, onlyChronicle, {
      chronicle: 'Saved prose.',
      polishPending: true,
      extrasDone: false,
      condensedDone: false,
      quickRecapDone: false,
      condensed: null,
    })
    expect(phases.write).not.toHaveBeenCalled()
    expect(phases.polish.mock.calls[0][0]).toMatchObject({ chronicle: 'Saved prose.', phaseTarget: LOCAL })
  })
})

describe('the condensed version and the quick recap', () => {
  const short = { narrative: 'Short.', bulletPoints: [] }
  const picked = { ...onlyChronicle, condensed: true, quickRecap: true }
  const saved = { chronicle: 'Saved prose.', polishPending: false, extrasDone: true, condensedDone: false, quickRecapDone: false, condensed: null }
  const recorded = (h: RunHost) => vi.mocked(h.record.completePhase6).mock.calls.map(([output]) => output)
  const formats = () => phases.condense.mock.calls.map(([args]) => args.format)

  it('writes both, saving the first before the second starts', async () => {
    const h = host({})
    phases.condense.mockResolvedValueOnce(short).mockRejectedValueOnce(new Error('stopped'))
    await expect(writeChosenOutputs(h, source, picked, saved)).rejects.toThrow('stopped')
    expect(formats()).toEqual([undefined, 'quickRecap'])
    expect(recorded(h)).toEqual([short])
  })

  it('goes on to the recap alone, and keeps the condensed version beside it', async () => {
    const h = host({})
    await writeChosenOutputs(h, source, picked, { ...saved, condensedDone: true, condensed: { ...short, narrative: 'Kept.' } })
    expect(formats()).toEqual(['quickRecap'])
    expect(recorded(h)).toEqual([{ narrative: 'Kept.', bulletPoints: [], quickRecap: short }])
  })

  it('sends the recap no lore and no persona', async () => {
    await writeChosenOutputs({ ...host({}), kb: [{ name: 'Lore.md' }] as never }, source, { ...picked, condensed: false }, saved)
    expect(phases.condense).toHaveBeenCalledTimes(1)
    expect(phases.condense.mock.calls[0][0]).toMatchObject({ kb: [], format: 'quickRecap', chronicle: 'Saved prose.' })
    expect(phases.condense.mock.calls[0][0].personaTemplates).toBeUndefined()
  })

  it('writes no recap unless it was picked', async () => {
    await writeChosenOutputs(host({}), source, { ...onlyChronicle, condensed: true }, saved)
    expect(formats()).toEqual([undefined])
  })

  it('records nothing when the recap comes back empty, and says so', async () => {
    phases.condense.mockResolvedValue({ narrative: '', bulletPoints: [] })
    const notify = vi.fn()
    const h = { ...host({}), notify }
    await writeChosenOutputs(h, source, { ...picked, condensed: false }, saved)
    expect(recorded(h)).toEqual([])
    expect(notify).toHaveBeenCalledWith({ type: 'quick_recap', written: false, unknownNames: [] })
  })
})

describe('a resumed run goes by its checkpoint', () => {
  const paused = (outputSelection?: OutputSelection) =>
    ({
      runId: 'run-paused',
      safetyMultiplier: 2,
      runFingerprint: 'fp',
      inputSnapshot: { phase1Chunks: ['one'], chunkSizeChars: 10, detachAttached: false, speakersByMarker: {} },
      refinementState: {
        ...initialRefinementState,
        rawTranscript: 'raw',
        groundedTranscript: 'g',
        campaign: 'Campaign-Paused',
        sessionNumber: 7,
        outputSelection,
      },
    }) as unknown as RunCheckpoint
  const sessions = { session: null, paused: null, switched: null }
  const chronicle: ResumeAction = { kind: 'continue', phase: 3, startChunkIndex: 1, priorPartial: 'Part one.', afterPhases: [6] }
  const prose = Array.from({ length: 1000 }, () => 'word').join(' ')

  it.each([
    ['the length saved with it', { chronicle: true, extras: false, condensed: true, condensePercentage: 50 }, 500],
    ['the usual length when none was saved', undefined, 200],
  ])('writes and condenses under its own campaign and session, at %s', async (_, selection, words) => {
    phases.polish.mockResolvedValue(prose)
    await resumeRun(host({}), paused(selection), chronicle, sessions)
    const identity = { campaign: 'Campaign-Paused', sessionNumber: 7 }
    expect(phases.write.mock.calls[0][0]).toMatchObject({ ...identity, startChunkIndex: 1, priorPartial: 'Part one.' })
    expect(phases.condense.mock.calls[0][0]).toMatchObject({ ...identity, targetWordCount: words })
  })

  it('paused in the audit, audits the finished grounding and stops at the questions', async () => {
    const audit: ResumeAction = { kind: 'restart', phase: 2, startChunkIndex: 0, afterPhases: [] }
    expect(await resumeRun(host({}), paused(), audit, sessions)).toEqual({ at: 'questions', count: 1 })
    expect(phases.audit.mock.calls[0][0]).toMatchObject({ rawTranscript: 'raw', groundedTranscript: 'g' })
    expect(phases.write).not.toHaveBeenCalled()
  })

  it('holds what it was saved with from the start, so stopping again saves it again', () => {
    const run = newActiveRun()
    const checkpoint = paused()
    takeUpPausedRun(run, checkpoint)
    expect(run).toMatchObject({
      id: 'run-paused',
      safetyMultiplier: 2,
      fingerprint: 'fp',
      inputSnapshot: checkpoint.inputSnapshot,
    })
  })
})
