import { describe, expect, it } from 'vitest'
import { paceFrom } from './transcriptionPace.js'
import type { SessionManifest } from './sessionManifest.js'

const run = (over: Record<string, unknown>): SessionManifest =>
  ({
    processing: {
      progress: {
        runState: 'done',
        lastActivityAt: 1,
        processedAudioMs: 3_600_000,
        throughput: 10,
        engine: { name: 'openrouter', model: 'm (OpenRouter)' },
        ...over,
      },
    },
  }) as unknown as SessionManifest

describe('paceFrom', () => {
  it('takes the newest finished run on the same engine and model', () => {
    const sessions = [run({ throughput: 11 }), run({ throughput: 22, lastActivityAt: 5 })]
    expect(paceFrom(sessions, 'openrouter', 'm (OpenRouter)')).toBe(22)
  })

  it('has nothing to go by for another engine or model, a failed run or a very short one', () => {
    const sessions = [
      run({ engine: { name: 'faster-whisper', model: 'large-v3' } }),
      run({ engine: { name: 'openrouter', model: 'other (OpenRouter)' } }),
      run({ runState: 'failed' }),
      run({ processedAudioMs: 60_000 }),
      // A retry of one short track of a long session: little was timed.
      run({ processedAudioMs: 14_400_000, timedAudioMs: 60_000 }),
      { processing: {} } as SessionManifest,
    ]
    expect(paceFrom(sessions, 'openrouter', 'm (OpenRouter)')).toBeNull()
  })

  it('takes any local model when none is named', () => {
    expect(paceFrom([run({ engine: { name: 'faster-whisper', model: 'small' }, throughput: 3 })], 'faster-whisper', null)).toBe(3)
  })
})
