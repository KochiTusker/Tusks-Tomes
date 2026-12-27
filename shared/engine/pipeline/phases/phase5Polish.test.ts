import { expect, it, vi } from 'vitest'
import { buildRefusalMarker } from '../refusalDetection.js'

const generate = vi.hoisted(() => vi.fn())
vi.mock('../chunkedGenerate.js', () => ({ chunkedGenerate: generate }))

import { runPhase5Polish } from './phase5Polish.js'

it('keeps the written passage when the model will not polish it, or it holds a mark for Repair', async () => {
  const onEvent = vi.fn()
  const marked = `The gate fell.${buildRefusalMarker('phase3_chronicle', 0, 1, 'r1')}`
  generate.mockImplementation(async (args) => {
    expect(args.refusalMarker(0, 1, 'r2')).toBe(args.chunks[0])
    expect(args.shouldSkip(0)).toBe(true)
    args.onPipelineEvent({ type: 'auto_fallback', reason: 'claude_refusal', repaired: false })
    args.onChunkDone(0, args.skipText(0))
  })
  const polished = await runPhase5Polish({
    chronicle: marked,
    kb: [],
    callbacks: { onEvent },
    phaseTarget: { target: 'local', isLocal: true, modelId: 'any', baseUrl: 'http://127.0.0.1:1' } as never,
  })
  expect(polished).toBe(marked.trim())
  expect(onEvent.mock.calls.map(([e]) => e.type)).not.toContain('auto_fallback')
})
