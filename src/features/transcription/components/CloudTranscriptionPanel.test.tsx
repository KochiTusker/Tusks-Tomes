// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_TRANSCRIPTION_ENGINE, type TranscriptionEngineStatus } from '@shared/contracts/transcriptionEngine'
import { CloudTranscriptionPanel } from './CloudTranscriptionPanel'

const getStatus = vi.fn<() => Promise<TranscriptionEngineStatus>>()
vi.mock('../lib/transcriptionEngineClient', () => ({ getEngineStatus: () => getStatus(), saveEngineConfig: vi.fn() }))
vi.mock('../lib/useSlowLocal', () => ({ useSlowLocalTranscription: () => null }))

const model = (id: string, usdPerHour: number) => ({ id, name: id, rates: [{ provider: 'P', usdPerHour, minBilledSeconds: 0 }] })
const status = (cloudModel: string, modelsFallback = false): TranscriptionEngineStatus => ({
  config: { ...DEFAULT_TRANSCRIPTION_ENGINE, engine: 'openrouter', cloudModel },
  cloudGpu: false,
  key: { state: 'ok', message: 'ok' },
  models: [model('openai/whisper-large-v3', 0.027), model('v/cheap', 0.012)],
  modelsFallback,
})

afterEach(cleanup)

describe('CloudTranscriptionPanel with local Whisper', () => {
  it('offers fast mode and cutting silence, and no switch for a list of names', async () => {
    const saved = { ...status('openai/whisper-large-v3'), config: { ...DEFAULT_TRANSCRIPTION_ENGINE, laughter: true, nameHints: true } }
    getStatus.mockResolvedValue(saved)
    render(<CloudTranscriptionPanel />)
    expect(await screen.findByRole('checkbox', { name: /^Fast mode\./ })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /^Cut silence/ })).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: /names?\b.*(hint|glossary)|hint/i })).toBeNull()
  })
})

describe('CloudTranscriptionPanel model list', () => {
  it('marks the models that cost less than the default', async () => {
    getStatus.mockResolvedValue(status('openai/whisper-large-v3'))
    render(<CloudTranscriptionPanel />)
    expect(await screen.findByRole('option', { name: 'v/cheap, from $0.012/h, cheaper' })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'openai/whisper-large-v3 (tested), from $0.027/h' })).toBeTruthy()
  })

  it('shows a saved model that left the list as the choice, and says why', async () => {
    getStatus.mockResolvedValue(status('v/gone'))
    render(<CloudTranscriptionPanel />)
    expect(await screen.findByText(/Tomes can't use v\/gone/)).toBeTruthy()
    expect((screen.getByLabelText('Cloud model') as HTMLSelectElement).value).toBe('v/gone')
  })

  it('does not blame the model when the list could not be read', async () => {
    getStatus.mockResolvedValue(status('v/gone', true))
    render(<CloudTranscriptionPanel />)
    expect(await screen.findByText(/could not be checked/)).toBeTruthy()
  })
})
