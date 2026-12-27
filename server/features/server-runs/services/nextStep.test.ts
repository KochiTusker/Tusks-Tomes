import { describe, expect, it } from 'vitest'
import { initialRefinementState, type RefinementState } from '../../../../shared/engine/pipeline/types.js'
import { nextStep, nextStepOfFollowUp } from './nextStep.js'

const at = (state: Partial<RefinementState>) =>
  nextStep({
    ...initialRefinementState,
    rawTranscript: 'T',
    outputSelection: { chronicle: true, extras: true, condensed: true, condensePercentage: 30 },
    ...state,
  })
const grounded = { groundedTranscript: 'G' }
const extras = { quotes: [], loot: [] } as unknown as RefinementState['extras']

describe('nextStep', () => {
  it.each([
    ['nothing yet', {}, { do: 'ground' }],
    ['stopped before the first part', { currentPhase: 'phase1_ground' }, { do: 'ground' }],
    ['part-way through correcting names', { currentPhase: 'phase1_ground', partialOutput: 'p' }, { do: 'resume', phase: 1 }],
    ['names corrected', { ...grounded, currentPhase: 'phase1_ground' }, { do: 'audit' }],
    ['part-way through the questions', { ...grounded, currentPhase: 'phase2_audit', partialOutput: 'p' }, { do: 'audit' }],
    ['the DM is wanted', { ...grounded, status: 'awaiting_dm' }, { do: 'ask' }],
    ['answered', { ...grounded, status: 'awaiting_outputs' }, { do: 'write' }],
    ['part-way through writing', { ...grounded, currentPhase: 'phase3_chronicle', partialOutput: 'p' }, { do: 'resume', phase: 3 }],
    ['part-way through the extras', { ...grounded, chronicle: 'C', currentPhase: 'phase4_extras', partialOutput: 'p' }, { do: 'resume', phase: 4 }],
    ['done', { ...grounded, chronicle: 'C', status: 'done' }, { do: 'save' }],
  ] as Array<[string, Partial<RefinementState>, object]>)('%s', (_name, state, step) => {
    expect(at(state)).toEqual(step)
  })

  it('polishes a chronicle that was finished just before the run stopped', () => {
    const step = at({ ...grounded, chronicle: 'C', currentPhase: 'phase3_chronicle' })
    expect(step).toMatchObject({ do: 'write', done: { chronicle: 'C', polishPending: true, extrasDone: false } })
  })

  it('does not write again what is written', () => {
    const step = at({ ...grounded, chronicle: 'C', extras, currentPhase: 'phase6_condense' })
    expect(step).toMatchObject({ do: 'write', done: { chronicle: 'C', polishPending: false, extrasDone: true, condensedDone: false } })
  })

  it('stopped after the condensed version, asks only for the quick recap', () => {
    const condensed = { narrative: 'Short.', bulletPoints: [] }
    const outputSelection = { chronicle: true, extras: true, condensed: true, condensePercentage: 30, quickRecap: true }
    const step = at({ ...grounded, chronicle: 'C', extras, condensed, outputSelection, currentPhase: 'phase6_condense' })
    expect(step).toMatchObject({ do: 'write', done: { extrasDone: true, condensedDone: true, quickRecapDone: false, condensed } })
  })
})

describe('nextStepOfFollowUp', () => {
  const adding = (state: Partial<RefinementState>) => nextStepOfFollowUp({ ...initialRefinementState, ...grounded, chronicle: 'C', ...state })

  it('writes from the chronicle there is, and never the chronicle itself', () => {
    expect(adding({})).toMatchObject({ do: 'write', done: { chronicle: 'C', polishPending: false, extrasDone: false } })
  })

  it('carries on from the finished parts of the extras, and begins a shorter version again', () => {
    expect(adding({ currentPhase: 'phase4_extras', partialOutput: 'p' })).toEqual({ do: 'resume', phase: 4 })
    expect(adding({ currentPhase: 'phase6_condense', partialOutput: 'p' })).toMatchObject({ do: 'write' })
  })

  it('saves what is written', () => {
    expect(adding({ status: 'done' })).toEqual({ do: 'save' })
  })
})
