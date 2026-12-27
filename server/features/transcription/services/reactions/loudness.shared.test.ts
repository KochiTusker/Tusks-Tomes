// Measuring a long session decodes every track and takes a minute or more.
// A second request while that runs (another click on "Use this transcript",
// or the warm-up after a run) must share the pass, not start its own.
import { describe, expect, it, vi } from 'vitest'

const manifest = vi.hoisted(() => ({ reads: 0, release: () => {} }))

vi.mock('../sessions/sessionManifest.js', () => ({
  readManifest: async () => {
    manifest.reads++
    await new Promise<void>((resolve) => { manifest.release = resolve })
    return null
  },
  audioDir: () => '/nowhere',
  sessionDir: () => '/nowhere',
}))

const { sessionLoudness, warmSessionLoudness } = await import('./loudness.js')

describe('sessionLoudness while a pass is running', () => {
  it('shares one pass between the warm-up and every request that arrives meanwhile', async () => {
    warmSessionLoudness('session-alpha')
    const first = sessionLoudness('session-alpha')
    const second = sessionLoudness('session-alpha')
    await vi.waitFor(() => expect(manifest.reads).toBe(1))
    manifest.release()
    expect(await first).toBeNull()
    expect(await second).toBeNull()
    expect(manifest.reads).toBe(1)

    // Once it is done, a later request measures again (or reads the cache).
    const later = sessionLoudness('session-alpha')
    await vi.waitFor(() => expect(manifest.reads).toBe(2))
    manifest.release()
    expect(await later).toBeNull()
  })
})
