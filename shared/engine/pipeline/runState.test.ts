import { describe, expect, it } from 'vitest'
import type { RefusalRecord } from './refusalDetection.js'
import { missingLinesAfter, recordsAtStart } from './runState.js'

const record = (id: string, phase: string, repaired = false) => ({ id, phase, repaired }) as RefusalRecord
const known = [record('a', 'phase2_audit'), record('b', 'phase2_audit', true), record('c', 'phase6_condense')]
const ids = (e: { phase: 'phase2_audit' | 'phase6_condense'; startChunkIndex?: number; quickRecap?: true; someLists?: true }) =>
  recordsAtStart(known, { type: 'phase_start', totalChunks: 3, ...e }).map((r) => r.id)

describe('the refused parts still missing once a phase starts', () => {
  it('forgets those of a phase written from its start, but for the repaired', () => {
    expect(ids({ phase: 'phase2_audit' })).toEqual(['b', 'c'])
    expect(ids({ phase: 'phase6_condense' })).toEqual(['a', 'b'])
  })

  it('keeps them when the phase goes on from where it stopped, for a quick recap, and when only some lists are redone', () => {
    expect(ids({ phase: 'phase2_audit', startChunkIndex: 2 })).toEqual(['a', 'b', 'c'])
    expect(ids({ phase: 'phase6_condense', quickRecap: true })).toEqual(['a', 'b', 'c'])
    expect(ids({ phase: 'phase2_audit', someLists: true })).toEqual(['a', 'b', 'c'])
  })
})

describe('the lines that seem to be missing', () => {
  const missing = { type: 'missing_lines' as const, phase: 'phase1_ground' as const, count: 2 }

  it('are counted over the parts, and afresh only when the names step starts over', () => {
    const two = missingLinesAfter(missingLinesAfter(undefined, missing), missing)
    expect(two).toBe(4)
    const start = { type: 'phase_start' as const, totalChunks: 3 }
    expect(missingLinesAfter(two, { ...start, phase: 'phase1_ground', startChunkIndex: 1 })).toBe(two)
    expect(missingLinesAfter(two, { ...start, phase: 'phase2_audit' })).toBe(two)
    expect(missingLinesAfter(two, { ...start, phase: 'phase1_ground' })).toBeUndefined()
  })
})
