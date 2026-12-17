// @vitest-environment jsdom

// The Upload panel used to keep the session it was building in component
// state only, so a reload (or, before the Sessions tab was force-mounted,
// a tab switch) came back to a blank panel while Whisper carried on in the
// background with no view onto it. These tests pin the record that now
// survives: what it restores, when it is trusted, and when it is dropped.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
  }),
}))

// Importing the real App would load the whole component tree. The panel
// only wants the event name.
vi.mock('@/App', () => ({ LOAD_TRANSCRIPT_EVENT: 'sbts:load-transcript' }))

vi.mock('@/platform/contexts/AddonContext', () => ({
  useAddons: () => ({ isEnabled: () => true, isLoaded: () => true }),
}))

vi.mock('@/features/transcription/lib/multitrackUpload', () => ({
  appendMultitrack: vi.fn(),
  cancelMultitrackUpload: vi.fn(async () => undefined),
  previewSpeakerFromFilename: (name: string) => ({ displayName: name }),
  startMultitrackTranscription: vi.fn(async () => undefined),
  uploadMultitrack: vi.fn(),
}))

// The live view is another stream's concern; here it only has to prove
// which session it was handed.
vi.mock('./LiveTranscript', () => ({
  LiveTranscript: ({ sessionId }: { sessionId: string }) => (
    <div data-testid="live-transcript">{sessionId}</div>
  ),
}))

vi.mock('@/features/transcription/lib/liveSession', () => ({
  getLiveSession: vi.fn(),
  refreshLiveLabels: vi.fn(),
}))

// The engine choice and the cloud estimate: local by default, so the
// estimate stays hidden unless a test picks the cloud engine.
vi.mock('@/features/transcription/lib/transcriptionEngineClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineStatus: vi.fn(async () => ({
    config: { version: 1, engine: 'local', cutSilence: false, cloudConcurrency: 8, cloudModel: 'openai/whisper-large-v3' },
    key: { state: 'unchecked', message: '' },
    models: [],
    cloudGpu: false,
    modelsFallback: false,
  })),
  getSpeechMeasure: vi.fn(),
}))

import { getLiveSession } from '@/features/transcription/lib/liveSession'
import { getEngineStatus, getSpeechMeasure } from '@/features/transcription/lib/transcriptionEngineClient'
import { DEFAULT_TRANSCRIPTION_ENGINE, type TranscriptionEngineStatus } from '@shared/contracts/transcriptionEngine'
import { LS_UPLOAD_SESSION } from '@/features/providers'
import { UploadPanel } from './UploadPanel'

const SESSION_ID = '0f3b2c1d-1111-4222-8333-444455556666'

const liveDone = {
  sessionId: SESSION_ID,
  active: false,
  pending: 0,
  processed: 3,
  enqueued: 3,
  cueCount: 40,
  errors: [],
  participants: [],
  sbv: 'WEBVTT-ish body',
  finalized: true,
}

function seedRecord(phase: 'committed' | 'transcribing' | 'ready' = 'transcribing') {
  localStorage.setItem(
    LS_UPLOAD_SESSION,
    JSON.stringify({
      sessionId: SESSION_ID,
      phase,
      committedBatches: [
        {
          partNumber: 1,
          summary: '1 zip — part-1.zip',
          fileCount: 1,
          speakerCount: 3,
          cumulativeDurationMs: 3_600_000,
          bytes: 1024,
        },
      ],
      sessionLabel: 'Night one',
    }),
  )
}

describe('UploadPanel — restoring a session across a reload', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getLiveSession).mockReset()
  })
  afterEach(() => cleanup())

  it('renders idle and asks the server nothing when there is no record', () => {
    render(<UploadPanel />)
    expect(screen.getByText('Multitrack audio upload')).toBeInTheDocument()
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(getLiveSession).not.toHaveBeenCalled()
  })

  it('restores a transcribing session and mounts LiveTranscript with its id', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockResolvedValue(liveDone)

    render(<UploadPanel />)

    // Restored synchronously from the record — no round-trip first.
    expect(screen.getByTestId('live-transcript')).toHaveTextContent(SESSION_ID)
    expect(getLiveSession).toHaveBeenCalledWith(SESSION_ID)
    // The server says it finished, so the header stops claiming Whisper
    // is still running.
    await screen.findByText('Transcription complete')
    expect(screen.getByText(/1 part stitched into one session/)).toBeInTheDocument()
  })

  it('drops the record and renders idle when the server no longer has the session', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockRejectedValue(
      new Error(`GET /api/sessions/${SESSION_ID}/live failed: HTTP 404`),
    )

    render(<UploadPanel />)

    await waitFor(() => {
      expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBeNull()
    })
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(screen.getByText('Multitrack audio upload')).toBeInTheDocument()
  })

  it('keeps the record when the check fails for any reason other than 404', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockRejectedValue(
      new Error(`GET /api/sessions/${SESSION_ID}/live failed: HTTP 503`),
    )

    render(<UploadPanel />)

    await waitFor(() => expect(getLiveSession).toHaveBeenCalled())
    // Give the rejection a turn to land, then assert nothing was thrown away.
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.getByTestId('live-transcript')).toHaveTextContent(SESSION_ID)
    const stored = JSON.parse(localStorage.getItem(LS_UPLOAD_SESSION) ?? 'null')
    expect(stored?.sessionId).toBe(SESSION_ID)
  })

  it('restores a committed-but-not-started session to the batch view', async () => {
    seedRecord('committed')
    vi.mocked(getLiveSession).mockResolvedValue({ ...liveDone, finalized: false, processed: 0 })

    render(<UploadPanel />)

    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(screen.getByText(/Saved so far — 1 part/)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /All audio uploaded — start transcription/ }),
    ).toBeInTheDocument()
    await waitFor(() => expect(getLiveSession).toHaveBeenCalledWith(SESSION_ID))
  })

  it('"Upload another session" clears the record', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockResolvedValue(liveDone)
    const user = userEvent.setup()

    render(<UploadPanel />)
    await screen.findByText('Transcription complete')

    await user.click(screen.getByRole('button', { name: 'Upload another session' }))

    expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBeNull()
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(screen.getByText('Multitrack audio upload')).toBeInTheDocument()
  })

  it('ignores a malformed record rather than restoring garbage', () => {
    localStorage.setItem(LS_UPLOAD_SESSION, JSON.stringify({ phase: 'transcribing' }))
    render(<UploadPanel />)
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(getLiveSession).not.toHaveBeenCalled()
  })
})

// The label box used to start empty even though the header above already
// named the campaign and session. It now starts from those two boxes, keeps
// following them until the user types their own label, and is frozen once
// Part 1 is saved.
describe('UploadPanel — session label starts from the header', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getLiveSession).mockReset()
  })
  afterEach(() => cleanup())

  const labelBox = () => screen.getByLabelText('Session label (optional)') as HTMLInputElement

  it('prefills the campaign and session number from the header', () => {
    localStorage.setItem('campaign', JSON.stringify('The Sunken Keep'))
    localStorage.setItem('sessionNumber', JSON.stringify(42))
    render(<UploadPanel />)
    expect(labelBox().value).toBe('The Sunken Keep — Session 42')
  })

  it('uses the session number alone when no campaign is named', () => {
    localStorage.setItem('sessionNumber', JSON.stringify(7))
    render(<UploadPanel />)
    expect(labelBox().value).toBe('Session 7')
  })

  it('keeps what the user typed', async () => {
    localStorage.setItem('campaign', JSON.stringify('The Sunken Keep'))
    localStorage.setItem('sessionNumber', JSON.stringify(42))
    const user = userEvent.setup()
    render(<UploadPanel />)
    await user.clear(labelBox())
    await user.type(labelBox(), 'Drow ambush')
    expect(labelBox().value).toBe('Drow ambush')
  })

  it('shows the restored label, not the header, for a session already saved', () => {
    localStorage.setItem('campaign', JSON.stringify('The Sunken Keep'))
    seedRecord('committed')
    vi.mocked(getLiveSession).mockResolvedValue({ ...liveDone, finalized: false, processed: 0 })
    render(<UploadPanel />)
    expect(screen.getByText('Night one')).toBeInTheDocument()
  })
})

describe('UploadPanel — cloud engine cost before Start', () => {
  const status = (engine: 'local' | 'openrouter', keyOk: boolean): TranscriptionEngineStatus => ({
    config: { ...DEFAULT_TRANSCRIPTION_ENGINE, engine },
    key: keyOk
      ? { state: 'ok', message: 'Key works.' }
      : { state: 'no-credit', message: 'Your OpenRouter key has no credit left.' },
    models: [
      {
        id: 'openai/whisper-large-v3',
        name: 'Whisper Large V3',
        rates: [
          { provider: 'DeepInfra', usdPerHour: 0.027, minBilledSeconds: 0 },
          { provider: 'Groq', usdPerHour: 0.111, minBilledSeconds: 10 },
        ],
      },
    ],
    cloudGpu: false,
    modelsFallback: false,
  } as TranscriptionEngineStatus)

  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getLiveSession).mockReset()
    vi.mocked(getLiveSession).mockResolvedValue({ ...liveDone, finalized: false, processed: 0 })
    vi.mocked(getSpeechMeasure).mockResolvedValue({
      tracks: 2,
      trackMs: 7_200_000,
      sentMs: 1_800_000,
      pieces: 200,
      billedMsAtMinimum: { '10': 2_500_000 },
    })
  })
  afterEach(cleanup)

  it('with the local engine, shows no estimate and measures nothing', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('local', false))
    seedRecord('committed')
    render(<UploadPanel />)
    const start = screen.getByRole('button', { name: /start transcription/ })
    await waitFor(() => expect(getEngineStatus).toHaveBeenCalled())
    expect(start).toBeEnabled()
    expect(getSpeechMeasure).not.toHaveBeenCalled()
  })

  it('with the cloud engine, prices the measured speech and keeps Start open', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', true))
    seedRecord('committed')
    render(<UploadPanel />)
    // 0.5 h of speech: $0.0135 at DeepInfra; Groq bills 2,500 s at its minimum.
    expect(await screen.findByText(/0\.5 h of speech in 2\.0 h of track audio/)).toBeInTheDocument()
    expect(screen.getByText(/Estimated cost/)).toHaveTextContent(/\$0\.01.*\$0\.08/)
    expect(screen.getByRole('button', { name: /start transcription/ })).toBeEnabled()
  })

  it('with the cloud engine and a key that cannot pay, Start waits', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', false))
    seedRecord('committed')
    render(<UploadPanel />)
    expect(await screen.findByText(/no credit left/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /start transcription/ })).toBeDisabled())
  })
})
