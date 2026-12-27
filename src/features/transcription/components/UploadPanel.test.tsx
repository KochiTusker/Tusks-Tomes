// @vitest-environment jsdom

// The Upload panel used to keep the session it was building in component
// state only, so a reload (or, before the Sessions tab was force-mounted,
// a tab switch) came back to a blank panel while Whisper carried on in the
// background with no view onto it. These tests pin the record that now
// survives: what it restores, when it is trusted, and when it is dropped.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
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

// This computer, as /api/system/info and the whisper.cpp status report it.
// An NVIDIA card by default, so the slow-computer notice stays away.
const machine = vi.hoisted(() => ({
  gpu: { detected: true, source: 'nvidia-smi' } as { detected: boolean; source: string | null; driver?: string; driverOk?: boolean },
  cpp: { configured: false } as { configured: boolean; binaryOk?: boolean; modelOk?: boolean; backends?: { cpuOnly: boolean } },
}))
vi.mock('@/features/maintenance', () => ({ getSystemInfo: vi.fn(async () => ({ gpu: machine.gpu })) }))
vi.mock('@shared/engine/platform/apiClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiJson: vi.fn(async () => machine.cpp),
}))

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

vi.mock('@/features/transcription/lib/sessionsClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listSessions: vi.fn(async () => []),
}))

// The live view is another stream's concern; here it only has to prove
// which session it was handed and let tests push phase updates back up.
const liveMock = vi.hoisted(() => ({
  onSend: undefined as ((sbv: string) => void | Promise<void>) | undefined,
  onPhaseChange: undefined as ((phase: string, incomplete?: boolean) => void) | undefined,
  onGone: undefined as (() => void) | undefined,
}))
vi.mock('./LiveTranscript', () => ({
  LiveTranscript: ({
    sessionId,
    onPhaseChange,
    onSendToRefinement,
    onGone,
  }: {
    sessionId: string
    onSendToRefinement?: (sbv: string) => void | Promise<void>
    onPhaseChange?: (phase: string, incomplete?: boolean) => void
    onGone?: () => void
  }) => {
    liveMock.onGone = onGone
    liveMock.onPhaseChange = onPhaseChange
    liveMock.onSend = onSendToRefinement
    return <div data-testid="live-transcript">{sessionId}</div>
  },
}))

vi.mock('@/features/transcription/lib/liveSession', () => ({
  getLiveSession: vi.fn(),
  refreshLiveLabels: vi.fn(),
}))

// The engine choice and the estimate before Start: local by default, and no
// answer to the estimate unless a test gives one.
vi.mock('@/features/transcription/lib/transcriptionEngineClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getEngineStatus: vi.fn(async () => ({
    config: { version: 1, engine: 'local', cutSilence: false, fastMode: false, laughter: false, cloudConcurrency: 8, cloudModel: 'openai/whisper-large-v3', cloudLanguage: 'en' },
    key: { state: 'unchecked', message: '' },
    models: [],
    cloudGpu: false,
    modelsFallback: false,
  })),
  getSpeechEstimate: vi.fn(() => new Promise(() => {})),
}))

import { getLiveSession } from '@/features/transcription/lib/liveSession'
import { getEngineStatus, getSpeechEstimate } from '@/features/transcription/lib/transcriptionEngineClient'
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
    liveMock.onPhaseChange = undefined
  })
  afterEach(() => cleanup())

  it('renders idle and asks the server nothing when there is no record', () => {
    render(<UploadPanel />)
    expect(screen.getByText('Your recordings')).toBeInTheDocument()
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
    expect(screen.getByText(/1 part in one session/)).toBeInTheDocument()
  })

  it('drops the record and renders idle when the server no longer has the session', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockRejectedValue(
      Object.assign(new Error('session not found'), { status: 404 }),
    )

    render(<UploadPanel />)

    await waitFor(() => {
      expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBeNull()
    })
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(screen.getByText('Your recordings')).toBeInTheDocument()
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

  it('says how far it has got, and nothing once the transcript is sent on, a reload later too', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockResolvedValue({ ...liveDone, finalized: false })
    const onStage = vi.fn()
    const { unmount } = render(<UploadPanel onStage={onStage} />)
    expect(onStage).toHaveBeenLastCalledWith('transcribing')
    act(() => liveMock.onPhaseChange?.('failed'))
    expect(onStage).toHaveBeenLastCalledWith('stopped')
    // Finished with somebody's track missing is not ready to be written up.
    act(() => liveMock.onPhaseChange?.('ready', true))
    expect(onStage).toHaveBeenLastCalledWith('stopped')
    expect(screen.queryByText('Transcription complete')).toBeNull()
    act(() => liveMock.onPhaseChange?.('ready'))
    expect(onStage).toHaveBeenLastCalledWith('ready')
    await act(async () => liveMock.onSend?.('words'))
    await waitFor(() => expect(onStage).toHaveBeenLastCalledWith('none'))
    unmount()

    vi.mocked(getLiveSession).mockResolvedValue(liveDone)
    onStage.mockClear()
    render(<UploadPanel onStage={onStage} />)
    await waitFor(() => expect(getLiveSession).toHaveBeenCalledTimes(2))
    expect(onStage.mock.calls).toEqual([['none']])
    await userEvent.click(screen.getByRole('button', { name: 'Upload another session' }))
    expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBeNull()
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
    expect(screen.getByText('Your recordings')).toBeInTheDocument()
  })

  it('a recording deleted while it is being turned into text is over: the page is free for the next', async () => {
    const stages: string[] = []
    localStorage.setItem(LS_UPLOAD_SESSION, JSON.stringify({ sessionId: SESSION_ID, phase: 'transcribing', committedBatches: [], sessionLabel: '' }))
    vi.mocked(getLiveSession).mockResolvedValue({ ...liveDone, finalized: false, runState: 'transcribing' })
    render(<UploadPanel onStage={(s) => void stages.push(s)} />)
    await screen.findByTestId('live-transcript')
    act(() => liveMock.onGone?.())
    expect(screen.queryByTestId('live-transcript')).toBeNull()
    expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBeNull()
    expect(stages.at(-1)).toBe('none')
  })

  it('leaves alone a record another tab wrote after this one opened', async () => {
    render(<UploadPanel />)
    const record = JSON.stringify({ sessionId: 'S-other', phase: 'committed', committedBatches: [], sessionLabel: '' })
    localStorage.setItem(LS_UPLOAD_SESSION, record)
    await userEvent.type(screen.getByLabelText(/Session label/), 'QA')
    expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBe(record)
  })

  it('ignores a malformed record rather than restoring garbage', () => {
    localStorage.setItem(LS_UPLOAD_SESSION, JSON.stringify({ phase: 'transcribing' }))
    render(<UploadPanel />)
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
    expect(getLiveSession).not.toHaveBeenCalled()
  })

  it('updates the heading and saved phase to ready without a reload when LiveTranscript finishes', async () => {
    seedRecord('committed')
    vi.mocked(getLiveSession).mockResolvedValue({
      ...liveDone,
      finalized: false,
      processed: 0,
      runState: 'idle',
    })
    const user = userEvent.setup()

    render(<UploadPanel />)
    await user.click(
      screen.getByRole('button', { name: /All audio uploaded — start transcription/ }),
    )
    expect(
      await screen.findByText('Upload complete — transcribing'),
    ).toBeInTheDocument()

    act(() => {
      liveMock.onPhaseChange?.('transcribing')
    })
    expect(
      screen.getByText('Upload complete — transcribing'),
    ).toBeInTheDocument()

    act(() => {
      liveMock.onPhaseChange?.('ready')
    })
    expect(screen.getByText('Transcription complete')).toBeInTheDocument()
    expect(
      screen.queryByText('Upload complete — transcribing'),
    ).not.toBeInTheDocument()
    const stored = JSON.parse(localStorage.getItem(LS_UPLOAD_SESSION) ?? 'null')
    expect(stored?.phase).toBe('ready')
  })

  it('updates a restored still-running session heading when LiveTranscript reports ready', async () => {
    seedRecord('transcribing')
    vi.mocked(getLiveSession).mockResolvedValue({
      ...liveDone,
      finalized: false,
      active: true,
      runState: 'transcribing',
    })

    render(<UploadPanel />)
    expect(
      await screen.findByText('Upload complete — transcribing'),
    ).toBeInTheDocument()

    act(() => {
      liveMock.onPhaseChange?.('ready')
    })
    expect(screen.getByText('Transcription complete')).toBeInTheDocument()
    const stored = JSON.parse(localStorage.getItem(LS_UPLOAD_SESSION) ?? 'null')
    expect(stored?.phase).toBe('ready')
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
    liveMock.onPhaseChange = undefined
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
    vi.mocked(getSpeechEstimate).mockResolvedValue({
      tracks: 2,
      trackMs: 7_200_000,
      sentMs: 1_800_000,
      pieces: 200,
      billedMsAtMinimum: { '10': 2_500_000 },
      totalTracks: 2,
      recordingMs: 3_600_000,
      allTrackMs: 7_200_000,
      players: 2,
      pace: null,
    })
  })
  afterEach(cleanup)

  it('with the local engine, shows length, speech and no charge, and keeps Start open', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('local', false))
    seedRecord('committed')
    render(<UploadPanel />)
    expect(await screen.findByText(/Speech with the silences cut/)).toHaveTextContent('30 min')
    expect(screen.getByText(/^Recording:/)).toHaveTextContent('1 h, 2 players')
    expect(screen.getByText(/Cost: free/)).toBeInTheDocument()
    expect(screen.getByText(/No time estimate yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start transcription/ })).toBeEnabled()
  })

  it('with the cloud engine, prices the measured speech and keeps Start open', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', true))
    seedRecord('committed')
    render(<UploadPanel />)
    // 0.5 h of speech: $0.0135 at DeepInfra; Groq bills 2,500 s at its minimum.
    expect(await screen.findByText(/Estimated cost/)).toHaveTextContent('$0.01 (without cutting the silences, $0.05)')
    expect(screen.getByText(/dearer one can bring this up to/)).toHaveTextContent('$0.08')
    expect(screen.getByRole('button', { name: /start transcription/ })).toBeEnabled()
  })

  it('while tracks are still being measured, gives a ceiling, a time, and leaves Start open', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', true))
    vi.mocked(getSpeechEstimate).mockResolvedValue({
      tracks: 1,
      trackMs: 3_600_000,
      sentMs: 360_000,
      pieces: 40,
      billedMsAtMinimum: { '10': 500_000 },
      totalTracks: 2,
      recordingMs: 3_600_000,
      allTrackMs: 7_200_000,
      players: 2,
      pace: 24,
    })
    seedRecord('committed')
    render(<UploadPanel />)
    expect(await screen.findByText(/1 of 2 tracks done/)).toBeInTheDocument()
    // 6 min of speech found and an hour not yet looked at: 1.1 h at $0.027.
    expect(screen.getByText(/Cost: about/)).toHaveTextContent('$0.03')
    expect(screen.getByText(/Time to transcribe/)).toHaveTextContent('about 5 min')
    expect(screen.queryByText(/Speech with the silences cut/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /start transcription/ })).toBeEnabled()
  })

  it('with the cloud engine and a key that cannot pay, Start waits', async () => {
    vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', false))
    seedRecord('committed')
    render(<UploadPanel />)
    expect(await screen.findByText(/no credit left/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /start transcription/ })).toBeDisabled())
  })

  it('with a saved cloud model that is no longer offered, says so and Start waits', async () => {
    const gone = status('openrouter', true)
    gone.config.cloudModel = 'example/gone'
    vi.mocked(getEngineStatus).mockResolvedValue(gone)
    seedRecord('committed')
    render(<UploadPanel />)
    expect(await screen.findByText(/can't use this model/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /start transcription/ })).toBeDisabled())
  })

  describe('on a computer where local Whisper runs on the processor', () => {
    const slowTitle = /Transcribing on this computer will be slow/
    beforeEach(() => {
      machine.gpu = { detected: false, source: null }
      machine.cpp = { configured: false }
      vi.mocked(getSpeechEstimate).mockClear()
      vi.mocked(getEngineStatus).mockResolvedValue(status('local', false))
      seedRecord('committed')
    })
    afterEach(() => {
      machine.gpu = { detected: true, source: 'nvidia-smi' }
      machine.cpp = { configured: false }
    })

    it('says so, names the paid cloud option and that audio leaves, and leaves Start open', async () => {
      render(<UploadPanel />)
      expect(await screen.findByText(slowTitle)).toBeInTheDocument()
      expect(screen.getByText(/paid cloud transcription through OpenRouter/)).toHaveTextContent(
        /speech in your recording leaves this computer.*stays off unless you choose it/,
      )
      expect(screen.getByRole('button', { name: /start transcription/ })).toBeEnabled()
    })

    it('the button opens Settings and chooses nothing', async () => {
      const tabs: string[] = []
      const listen = (e: Event) => tabs.push((e as CustomEvent).detail.tab)
      window.addEventListener('sbts:switch-tab', listen)
      render(<UploadPanel />)
      await userEvent.click(await screen.findByRole('button', { name: 'See cloud transcription in Settings' }))
      window.removeEventListener('sbts:switch-tab', listen)
      expect(tabs).toEqual(['settings'])
    })

    it('names the driver when the card is there but too old to use', async () => {
      machine.gpu = { detected: true, source: 'nvidia-smi', driver: '537.13', driverOk: false }
      render(<UploadPanel />)
      expect(await screen.findByText(/driver \(537\.13\) is too old/)).toBeInTheDocument()
    })

    it('stays away with an NVIDIA card', async () => {
      machine.gpu = { detected: true, source: 'nvidia-smi', driverOk: true }
      render(<UploadPanel />)
      await waitFor(() => expect(getEngineStatus).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByText(slowTitle)).toBeNull()
    })

    it('stays away when a whisper.cpp build already uses the card', async () => {
      machine.cpp = { configured: true, binaryOk: true, modelOk: true }
      render(<UploadPanel />)
      await waitFor(() => expect(getEngineStatus).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByText(slowTitle)).toBeNull()
    })

    it('still warns when the whisper.cpp build only uses the processor', async () => {
      machine.cpp = { configured: true, binaryOk: true, modelOk: true, backends: { cpuOnly: true } }
      render(<UploadPanel />)
      expect(await screen.findByText(slowTitle)).toBeInTheDocument()
    })

    it('shows the cost once the cloud engine is chosen in Settings, without a reload', async () => {
      render(<UploadPanel />)
      expect(await screen.findByText(slowTitle)).toBeInTheDocument()
      vi.mocked(getEngineStatus).mockResolvedValue(status('openrouter', true))
      act(() => {
        window.dispatchEvent(new CustomEvent('sbts:transcription-engine-changed'))
      })
      expect(await screen.findByText(/Estimated cost/)).toBeInTheDocument()
      expect(screen.queryByText(slowTitle)).toBeNull()
    })

    it('stays away when a cloud GPU job does the transcribing', async () => {
      vi.mocked(getEngineStatus).mockResolvedValue({ ...status('local', false), cloudGpu: true })
      render(<UploadPanel />)
      await waitFor(() => expect(getEngineStatus).toHaveBeenCalled())
      await act(async () => {})
      expect(screen.queryByText(slowTitle)).toBeNull()
    })
  })
})
