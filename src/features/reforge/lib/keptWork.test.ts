/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it } from 'vitest'
import type { ReforgeConfig } from '@shared/engine/pipeline/reforge'
import { describeKeptWork, forgetStoppedInThePage, stoppedInThePage } from './keptWork'

const cfg = (over: Partial<ReforgeConfig> = {}): ReforgeConfig => ({
  regenerateChronicle: false,
  doExtras: true,
  doCondense: true,
  extrasSource: 'transcript',
  geminiTier: 'paid',
  ...over,
})
const part = { nextChunk: 5, totalChunks: 6, chunkSizeChars: 30_000, partial: '{"jests":[],"gore":[],"quotes":[]}' }

describe('describeKeptWork', () => {
  it.each([
    ['the finished chunks and what a resume still runs', cfg(), { inFlight: { phase: 'phase4', ...part } }, 'Kept: Extras chunks 1–5 of 6. Resume runs Extras from chunk 6 and Condense.'],
    [
      'every phase still to run after a stop in the chronicle rewrite',
      cfg({ regenerateChronicle: true }),
      { inFlight: { phase: 'phase3', ...part } },
      'Kept: Chronicle rewrite chunks 1–5 of 6. Resume runs Chronicle rewrite from chunk 6, Extras and Condense.',
    ],
    ['a finished phase as kept whole', cfg(), { extras: { jests: ['j'], gore: [], quotes: [] } }, 'Kept: the extras. Resume runs Condense.'],
    ['nothing when nothing is finished', cfg({ doExtras: false }), {}, 'Nothing finished yet. Resume runs Condense.'],
  ] as const)('names %s', (_what, config, work, said) => {
    expect(describeKeptWork(config, work as Parameters<typeof describeKeptWork>[1])).toBe(said)
  })
})

it('a condensed version that is written is not written again', () => {
  const config = { doCondense: true, doQuickRecap: true, doExtras: false, regenerateChronicle: false, extrasSource: 'chronicle', geminiTier: 'auto' } as ReforgeConfig
  expect(describeKeptWork(config, { condensed: { narrative: 'Short.', bulletPoints: [] } })).toBe('Kept: the condensed version. Resume runs the quick recap.')
})

describe('one that stopped in the page, before Reforge ran on the server', () => {
  beforeEach(() => localStorage.clear())
  // As 3.0 wrote it.
  const left = {
    version: 1,
    savedAt: '2026-09-24T01:12:42.000Z',
    sourceId: 'lib-entry-1',
    campaign: 'Campaign-Alpha',
    sessionNumber: 7,
    config: cfg({ provider: 'openrouter', model: 'moonshotai/kimi-k3' }),
    provider: 'openrouter',
    modelLabel: 'Kimi K3',
    priorOutputs: { extras: null, condensed: null },
    progress: { inFlight: { phase: 'phase4', ...part } },
    stopReason: '402 This request would exceed your available credits',
  }

  it('is still there to be carried on, until it is taken up or discarded', () => {
    localStorage.setItem('reforge_resume', JSON.stringify(left))
    expect(stoppedInThePage()).toEqual({
      sourceId: 'lib-entry-1',
      written: false,
      config: left.config,
      modelLabel: 'Kimi K3',
      work: left.progress,
      campaign: 'Campaign-Alpha',
      sessionNumber: 7,
      reason: left.stopReason,
    })
    forgetStoppedInThePage()
    expect(stoppedInThePage()).toBeNull()
  })

  it.each([[{ version: 1, sourceId: 'x' }], [{ ...left, version: 2 }], ['text']])('is ignored when it cannot be used: %j', (stored) => {
    localStorage.setItem('reforge_resume', JSON.stringify(stored))
    expect(stoppedInThePage()).toBeNull()
  })
})
