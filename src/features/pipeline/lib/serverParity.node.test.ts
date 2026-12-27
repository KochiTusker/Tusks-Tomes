// Server parity, server side: the same full runs as
// serverParity.browser.test.ts, on Vitest's node environment (no DOM, no
// window, no document) with the `node` build of @google/genai a server
// import resolves. Every request must match the browser's recording in
// ./__golden__/wire/ byte for byte. See ./__golden__/wire.ts.
//
// The one thing provided here that plain Node lacks is localStorage, as an
// in-memory store: the engine still reads its settings from it (provider
// and guardrail settings, run spend). That is the list of browser-only
// reads a server host has to answer, and the test below pins it.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { teardownWorld } from './__golden__/harness'
import { MemoryStorage } from './__golden__/memoryStorage'
import { WIRE_SCENARIOS, runWireScenario, runtimeHeaderShape, sharedRecording } from './__golden__/wire'

vi.mock('@google/genai', async () => await import('@google/genai/node'))
vi.mock('@shared/engine/pipeline/exampleNames', async () => (await import('./__golden__/harness')).exampleNamesMockFactory())

const storage = new MemoryStorage()

beforeAll(() => {
  // A plain property, not vi.stubGlobal: the harness's teardown clears it
  // after unstubbing globals.
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
})

afterEach(() => teardownWorld())

describe('server parity: server (node, no DOM, node SDK build)', () => {
  it('runs with no DOM at all', () => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined')
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined')
  })

  it.each(Object.keys(WIRE_SCENARIOS))('%s', async (name) => {
    const result = await runWireScenario(name)
    await expect(sharedRecording(result)).toMatchFileSnapshot(`./__golden__/wire/${name}.json`)
    expect(runtimeHeaderShape(result.recording)).toMatchSnapshot()
  }, 120_000)

  it('reads only these browser-storage keys', () => {
    expect([...storage.touched].sort()).toMatchSnapshot()
  })
})
