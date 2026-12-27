// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LS_SBV_REPAIR } from '@/features/providers'
import { initialSbvRepairState } from '@/features/pipeline'
import { CaptionRepair } from './CaptionRepair'

vi.mock('@/features/lore', async (real) => ({ ...(await real<object>()), useLoreDocuments: () => ({ documents: [] }) }))
vi.mock('@/features/pipeline', async (real) => ({ ...(await real<object>()), useCloudKeyStatus: () => ({ apiKeyMissing: false }) }))

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('a caption file whose repair stopped with its page', () => {
  it('can be begun again', () => {
    const cue = { startStr: '0:00:01.000', endStr: '0:00:02.000', startMs: 1000, endMs: 2000, text: 'hello' }
    localStorage.setItem(LS_SBV_REPAIR, JSON.stringify({ ...initialSbvRepairState, fileName: 'a.sbv', originalCues: [cue], cues: [cue], status: 'running', totalChunks: 3, currentChunkIndex: 1 }))
    render(<CaptionRepair />)
    expect(screen.getByRole('button', { name: 'Repair captions' })).toBeTruthy()
    expect(screen.queryByText('Repairing captions')).toBeNull()
  })
})
