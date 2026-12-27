// The phase reducer every run's usage is recorded with (spend meter today,
// server-side runs later). Pins: which phase each real call label lands in,
// and how a call adds to its phase's totals.

import { describe, expect, it } from 'vitest'
import { addPhaseUsage, phaseOfLabel } from './runUsage'

describe('phaseOfLabel', () => {
  // Every context label the app sends today, copied from the call sites.
  it.each([
    ['Phase 1 (Grounding) — chunk 2/5', 'grounding'],
    ['Phase 2 (Audit) — chunk 1/3', 'audit'],
    ['Phase 3 (Chronicle) — chunk 4/7', 'chronicle'],
    ['Phase 3 (Chronicle) — chunk 4/7 [paid fallback — free blocked]', 'chronicle'],
    ['Phase 3.5 (Polish) — chunk 1/2', 'polish'],
    ['Phase 4 (Extras) — chunk 3/3', 'extras'],
    ['Phase 4 (Extras) — final curation', 'extras'],
    ['Phase 5 (Condense) — chunk 1/1 (retry: previous output unreadable)', 'condense'],
    ['Repair phase3_chronicle chunk 2/4 [gemini paid]', 'chronicle'],
    ['Repair phase1_ground chunk 1/4 [gemini free]', 'grounding'],
    ['Restore — chronicle [chunk 3]', 'chronicle'],
    ['Restore — extras [chunk 1]', 'extras'],
    ['SBV Repair — chunk 2/9', 'captions'],
    ['Persona generation', 'other'],
    ['Vault map', 'other'],
    [undefined, 'other'],
  ])('%s → %s', (label, phase) => {
    expect(phaseOfLabel(label)).toBe(phase)
  })
})

describe('addPhaseUsage', () => {
  const call = { inputTokens: 1000, cachedInputTokens: 600, outputTokens: 50, thinkingTokens: 10, ms: 1500, dollars: 0.01 }

  it('adds calls to their phase and keeps phases in run order', () => {
    let rows = addPhaseUsage([], 'chronicle', call)
    rows = addPhaseUsage(rows, 'grounding', call)
    rows = addPhaseUsage(rows, 'chronicle', { ...call, cachedInputTokens: undefined, thinkingTokens: undefined })
    expect(rows.map((r) => r.phase)).toEqual(['grounding', 'chronicle'])
    expect(rows[1]).toEqual({
      phase: 'chronicle',
      calls: 2,
      inputTokens: 2000,
      cachedInputTokens: 600,
      outputTokens: 100,
      thinkingTokens: 10,
      ms: 3000,
      dollars: 0.02,
    })
  })

  it('never counts more cached tokens than were read, nor negative time', () => {
    const rows = addPhaseUsage([], 'audit', { inputTokens: 10, cachedInputTokens: 99, outputTokens: 1, ms: -5, dollars: 0 })
    expect(rows[0].cachedInputTokens).toBe(10)
    expect(rows[0].ms).toBe(0)
  })

  it('does not change the rows it was given', () => {
    const before = addPhaseUsage([], 'audit', call)
    const snapshot = JSON.stringify(before)
    addPhaseUsage(before, 'audit', call)
    expect(JSON.stringify(before)).toBe(snapshot)
  })
})
