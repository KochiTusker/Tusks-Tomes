/** @vitest-environment jsdom */
//
// Server parity, browser side: a full run per connection through the REAL
// cloud SDKs under jsdom, with the `web` build of @google/genai the browser
// bundle ships. serverParity.node.test.ts runs the same scenarios on plain
// Node and must match the same recordings in ./__golden__/wire/. See
// ./__golden__/wire.ts.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { teardownWorld } from './__golden__/harness'
import { WIRE_SCENARIOS, runWireScenario, runtimeHeaderShape, sharedRecording } from './__golden__/wire'

vi.mock('@google/genai', async () => await import('@google/genai/web'))
vi.mock('@shared/engine/pipeline/exampleNames', async () => (await import('./__golden__/harness')).exampleNamesMockFactory())

afterEach(() => teardownWorld())

describe('server parity: browser (jsdom, web SDK build)', () => {
  it.each(Object.keys(WIRE_SCENARIOS))('%s', async (name) => {
    const result = await runWireScenario(name)
    await expect(sharedRecording(result)).toMatchFileSnapshot(`./__golden__/wire/${name}.json`)
    expect(runtimeHeaderShape(result.recording)).toMatchSnapshot()
  }, 120_000)
})
