import { describe, expect, it } from 'vitest'
import { initialRefinementState, type PipelineStatus } from '@shared/engine/pipeline/types'
import { keptAfterRestart } from './keptAfterRestart'

const record = (status: PipelineStatus, more = {}) => JSON.stringify({ ...initialRefinementState, campaign: 'PC-Alpha', sessionNumber: 7, status, rawTranscript: 'the first', ...more })

describe('what a browser keeps after Tomes restarts', () => {
  it.each(['idle', 'error', 'done', 'phase6_condense', 'awaiting_dm', 'awaiting_outputs'] as const)('keeps %s as it is', (status) => {
    expect(keptAfterRestart(record(status))).toBe(record(status))
  })

  it.each(['phase1_ground', 'phase4_extras'] as const)('clears a run in %s', (status) => {
    expect(keptAfterRestart(record(status))).toBeNull()
  })

  it('opens the transcript that waited behind such a run', () => {
    const kept = JSON.parse(keptAfterRestart(record('phase4_extras', { waitingTranscript: 'the second' })) ?? 'null')
    expect(kept).toMatchObject({ status: 'idle', rawTranscript: 'the second', campaign: 'PC-Alpha', sessionNumber: 7, chronicle: '' })
    expect(kept.waitingTranscript).toBeUndefined()
  })

  it('makes nothing of what it cannot read', () => {
    expect(keptAfterRestart('{')).toBeNull()
    expect(keptAfterRestart(null)).toBeNull()
  })
})
