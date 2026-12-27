// @vitest-environment jsdom

// The sessions list is the only surface that outlives the Upload panel: a
// job started from here, or one restored after a restart, had no way back
// into the live transcript view. These tests pin the row's "View
// transcript" toggle and the status line that prefers audio time over an
// utterance percentage.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { recordingMs } from './SessionsList'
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

// The live view is another stream's concern. The stub proves which session
// it was handed and lets a test drive its hand-off callback.
vi.mock('./LiveTranscript', () => ({
  LiveTranscript: ({
    sessionId,
    onSendToRefinement,
  }: {
    sessionId: string
    onSendToRefinement?: (sbv: string) => void
  }) => (
    <div data-testid="live-transcript">
      {sessionId}
      <button type="button" onClick={() => onSendToRefinement?.('sbv body')}>
        Use this transcript
      </button>
    </div>
  ),
}))

vi.mock('@/features/transcription/lib/multitrackUpload', () => ({
  deleteSessionAudio: vi.fn(),
}))

vi.mock('@/features/transcription/lib/sessionsClient', () => ({
  listSessions: vi.fn(),
  getTranscribeStatus: vi.fn(),
  deleteOriginals: vi.fn(),
  deleteSession: vi.fn(),
  originalDownloadUrl: (id: string, name: string) => `/api/sessions/${id}/original/${encodeURIComponent(name)}`,
  sbvForChronicle: vi.fn(),
  sbvDownloadUrl: (id: string) => `/api/sessions/${id}/sbv`,
  startTranscribe: vi.fn(),
  trackDownloadUrl: (id: string, who: string, name: string) => `/api/sessions/${id}/audio/${who}/${encodeURIComponent(name)}`,
  getSessionLaughter: vi.fn(async () => ({ state: 'off', report: null })),
}))

import { deleteSessionAudio } from '@/features/transcription/lib/multitrackUpload'
import {
  deleteOriginals,
  getTranscribeStatus,
  listSessions,
  sbvForChronicle,
  startTranscribe,
  type SessionManifest,
  type TranscribeProgress,
} from '@/features/transcription/lib/sessionsClient'
import { fmtAudioMs, processingLabel, SessionsList } from './SessionsList'

const RUNNING_ID = 'aaaaaaaa-0000-4000-8000-000000000001'
const PROCESSED_ID = 'bbbbbbbb-0000-4000-8000-000000000002'
const EMPTY_ID = 'cccccccc-0000-4000-8000-000000000003'

function manifest(over: Partial<SessionManifest> & { sessionId: string }): SessionManifest {
  return {
    version: 1,
    guildId: 'guild',
    voiceChannelId: 'channel',
    voiceChannelName: 'Table',
    startedAt: '2026-01-01T19:00:00.000Z',
    endedAt: '2026-01-01T23:03:00.000Z',
    participants: [
      {
        discordUserId: 'speaker-one',
        utterances: [
          {
            utteranceId: 'ut-1',
            startedAtMs: 0,
            endedAtMs: 60_000,
            filename: 'speaker-one.flac',
            durationMs: 60_000,
          },
        ],
      },
    ],
    processing: { transcribedAt: null, sbvPath: null },
    ...over,
  }
}

const HOUR = 3_600_000
const MINUTE = 60_000

const runningWithAudio: TranscribeProgress = {
  state: 'running',
  runState: 'transcribing',
  utterancesTotal: 40,
  utterancesDone: 12,
  errors: [],
  startedAt: 1,
  processedAudioMs: 1 * HOUR + 12 * MINUTE,
  totalAudioMs: 4 * HOUR + 3 * MINUTE,
}

const runningLegacy: TranscribeProgress = {
  state: 'running',
  utterancesTotal: 40,
  utterancesDone: 12,
  errors: [],
  startedAt: 1,
}

describe('fmtAudioMs', () => {
  it('reads like a person would say it', () => {
    expect(fmtAudioMs(0)).toBe('0s')
    expect(fmtAudioMs(40_000)).toBe('40s')
    expect(fmtAudioMs(12 * MINUTE)).toBe('12m')
    expect(fmtAudioMs(1 * HOUR + 12 * MINUTE)).toBe('1h 12m')
    expect(fmtAudioMs(4 * HOUR + 3 * MINUTE)).toBe('4h 03m')
  })
})

describe('processingLabel', () => {
  const recorded = manifest({ sessionId: RUNNING_ID })

  it('prefers audio figures when the server reports them', () => {
    expect(processingLabel(recorded, runningWithAudio)).toBe(
      'Transcribing · 1h 12m of 4h 03m audio (12 of 40 tracks)',
    )
  })

  it('falls back to the utterance percentage for an older server', () => {
    expect(processingLabel(recorded, runningLegacy)).toBe('Transcribing 30% (12/40)')
  })

  it('names an interrupted run and a failed run', () => {
    expect(processingLabel(recorded, { ...runningLegacy, runState: 'interrupted' })).toMatch(
      /^Interrupted/,
    )
    expect(processingLabel(recorded, { ...runningLegacy, runState: 'failed' })).toBe('Failed')
    expect(processingLabel(recorded, { ...runningLegacy, state: 'error' })).toBe('Failed')
  })

  it('reports the transitional run states while running', () => {
    expect(processingLabel(recorded, { ...runningWithAudio, runState: 'loading_model' })).toMatch(
      /^Loading/,
    )
    expect(processingLabel(recorded, { ...runningWithAudio, runState: 'finalising' })).toMatch(
      /^Finalising/,
    )
  })

  it('reads the manifest when there is no job', () => {
    expect(processingLabel(recorded, null)).toBe('Recorded')
    expect(
      processingLabel(
        manifest({
          sessionId: PROCESSED_ID,
          processing: { transcribedAt: '2026-01-02T00:00:00.000Z', sbvPath: 'session.sbv' },
        }),
        null,
      ),
    ).toBe('Processed')
  })
})

describe('SessionsList — viewing a transcript from a row', () => {
  beforeEach(() => {
    vi.mocked(listSessions).mockReset()
    vi.mocked(getTranscribeStatus).mockReset()
  })
  afterEach(() => cleanup())

  function seed() {
    vi.mocked(listSessions).mockResolvedValue([
      manifest({ sessionId: RUNNING_ID }),
      manifest({
        sessionId: PROCESSED_ID,
        processing: { transcribedAt: '2026-01-02T00:00:00.000Z', sbvPath: 'session.sbv' },
      }),
      // Audio never uploaded: nothing to transcribe, nothing to view.
      manifest({ sessionId: EMPTY_ID, participants: [] }),
    ])
    vi.mocked(getTranscribeStatus).mockImplementation(async (id: string) =>
      id === RUNNING_ID ? runningWithAudio : null,
    )
  }

  it('shows the audio figures on a running row and offers its transcript', async () => {
    seed()
    render(<SessionsList />)

    await screen.findByText('Transcribing · 1h 12m of 4h 03m audio (12 of 40 tracks)')
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(3)

    const [running, processed, empty] = rows
    expect(within(running).getByRole('button', { name: /View transcript/ })).toBeInTheDocument()
    expect(within(processed).getByRole('button', { name: /View transcript/ })).toBeInTheDocument()
    expect(within(empty).queryByRole('button', { name: /View transcript/ })).not.toBeInTheDocument()
  })

  it('offers the speakers, not a transcript, before anything is turned into text', async () => {
    vi.mocked(listSessions).mockResolvedValue([manifest({ sessionId: RUNNING_ID })])
    vi.mocked(getTranscribeStatus).mockResolvedValue(null)
    render(<SessionsList />)

    expect(await screen.findByRole('button', { name: 'View speakers' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /transcript/i })).not.toBeInTheDocument()
    expect(screen.getByText(/1 participant · 1 audio file/)).toBeInTheDocument()
  })

  it('mounts LiveTranscript with that row\'s id, one row at a time', async () => {
    seed()
    const user = userEvent.setup()
    render(<SessionsList />)

    await screen.findByText(/Transcribing · 1h 12m/)
    const [running, processed] = screen.getAllByRole('listitem')

    await user.click(within(running).getByRole('button', { name: /View transcript/ }))
    expect(screen.getByTestId('live-transcript')).toHaveTextContent(RUNNING_ID)
    expect(within(running).getByRole('button', { name: /Hide transcript/ })).toBeInTheDocument()

    // Opening a second row closes the first: one poll loop at a time.
    await user.click(within(processed).getByRole('button', { name: /View transcript/ }))
    const open = screen.getAllByTestId('live-transcript')
    expect(open).toHaveLength(1)
    expect(open[0]).toHaveTextContent(PROCESSED_ID)

    await user.click(within(processed).getByRole('button', { name: /Hide transcript/ }))
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument()
  })

  it('hands the transcript on with when it was played', async () => {
    seed()
    const user = userEvent.setup()
    const onSend = vi.fn()

    render(<SessionsList onSendToRefinement={onSend} />)
    await screen.findByText(/Transcribing · 1h 12m/)
    const [running] = screen.getAllByRole('listitem')
    await user.click(within(running).getByRole('button', { name: /View transcript/ }))
    await user.click(within(running).getByRole('button', { name: 'Use this transcript' }))

    // LiveTranscript hands over the body alone; the row knows the recording.
    expect(onSend).toHaveBeenCalledWith('sbv body', { playedMinutes: 1 })
  })

  it('Use this transcript says it is preparing and takes one press until the transcript arrives', async () => {
    seed()
    let release = (_sbv: string) => {}
    vi.mocked(sbvForChronicle).mockReset().mockImplementation(
      () => new Promise<string>((resolve) => { release = resolve }),
    )
    const user = userEvent.setup()
    const onSend = vi.fn()
    render(<SessionsList onSendToRefinement={onSend} />)
    await screen.findByText(/Transcribing · 1h 12m/)
    const processed = screen.getAllByRole('listitem')[1]
    await user.click(within(processed).getByRole('button', { name: 'Use this transcript' }))
    const busy = within(processed).getByRole('button', { name: /Preparing the transcript/ }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    await user.click(busy)
    expect(sbvForChronicle).toHaveBeenCalledTimes(1)
    release('tagged body')
    await waitFor(() => expect(onSend).toHaveBeenCalledWith('tagged body', { playedMinutes: 1, transcribedOn: expect.any(String) }))
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(await within(processed).findByRole('button', { name: 'Use this transcript' })).toBeInTheDocument()
  })

  it('Process takes one press while the start request is on its way', async () => {
    vi.mocked(listSessions).mockResolvedValue([manifest({ sessionId: EMPTY_ID })])
    vi.mocked(getTranscribeStatus).mockResolvedValue(null)
    let release = () => {}
    vi.mocked(startTranscribe).mockReset().mockImplementation(
      () => new Promise((resolve) => { release = () => resolve(runningWithAudio) }),
    )
    const user = userEvent.setup()
    render(<SessionsList />)
    await user.click(await screen.findByRole('button', { name: 'Process' }))
    const busy = screen.getByRole('button', { name: /Running…/ }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    await user.click(busy)
    expect(startTranscribe).toHaveBeenCalledTimes(1)
    release()
  })
})

describe('SessionsList — a track that failed', () => {
  afterEach(() => cleanup())

  it('says whose track is missing and offers it again, not the incomplete transcript', async () => {
    const incomplete = manifest({
      hasTracks: true,
      sessionId: PROCESSED_ID,
      processing: {
        transcribedAt: '2026-01-02T00:00:00.000Z',
        sbvPath: 'session.sbv',
        errors: ['u_b2/u_t1: decode failed', 'note: moved to the CPU'],
      },
    })
    incomplete.participants = [{ ...incomplete.participants[0], discordUserId: 'u_b2', discordDisplayName: 'pc-beta' }]
    vi.mocked(listSessions).mockResolvedValue([incomplete])
    vi.mocked(getTranscribeStatus).mockResolvedValue(null)
    render(<SessionsList onSendToRefinement={vi.fn()} />)
    expect(await screen.findByText(/pc-beta's track is missing from this transcript/)).toBeInTheDocument()
    expect(screen.getByText('Not complete')).toBeInTheDocument()
    expect(screen.queryByText('Processed')).toBeNull()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Use this transcript' })).toBeNull()
  })
})

describe('SessionsList — the original upload', () => {
  const withZip = manifest({
    sessionId: PROCESSED_ID,
    originals: [{ filename: 'Session 1.zip', bytes: 2 * 1024 ** 3 }],
    hasTracks: true,
    processing: { transcribedAt: '2026-01-02T00:00:00.000Z', sbvPath: 'session.sbv' },
  })
  const ask = vi.fn(() => true)

  beforeEach(() => {
    ask.mockClear()
    vi.stubGlobal('confirm', ask)
    vi.mocked(deleteOriginals).mockResolvedValue({ bytesFreed: 2 * 1024 ** 3 })
    vi.mocked(deleteSessionAudio).mockResolvedValue({ bytesFreed: 1 })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('downloads with one press and can be deleted on its own', async () => {
    vi.mocked(listSessions).mockResolvedValue([withZip])
    render(<SessionsList />)
    const link = await screen.findByRole('link', { name: /Session 1\.zip \(2(\.\d+)? GB\)/ })
    expect(link.getAttribute('href')).toBe(`/api/sessions/${PROCESSED_ID}/original/Session%201.zip`)
    await userEvent.click(screen.getByRole('button', { name: 'Delete original' }))
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('The audio tracks stay.'))
    expect(deleteOriginals).toHaveBeenCalledWith(PROCESSED_ID)
  })

  it('offers the audio files themselves when no zip was kept', async () => {
    const loose = manifest({ sessionId: PROCESSED_ID, hasTracks: true })
    loose.participants[0].utterances = [{ ...loose.participants[0].utterances[0], filename: 'one 1.flac' }]
    vi.mocked(listSessions).mockResolvedValue([loose])
    const { unmount } = render(<SessionsList />)
    const link = await screen.findByRole('link', { name: /one 1\.flac/, hidden: true })
    expect(link.getAttribute('href')).toBe(`/api/sessions/${PROCESSED_ID}/audio/${loose.participants[0].discordUserId}/one%201.flac`)
    unmount()
    vi.mocked(listSessions).mockResolvedValue([{ ...loose, hasTracks: false }])
    render(<SessionsList />)
    await screen.findAllByRole('button')
    expect(screen.queryByText('Save the recording')).toBeNull()
  })

  it('says when the original is the last copy', async () => {
    vi.mocked(listSessions).mockResolvedValue([{ ...withZip, hasTracks: false }])
    render(<SessionsList />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete original' }))
    expect(ask).toHaveBeenCalledWith(expect.stringContaining('the last copy of this recording in Tomes'))
  })

  it('says before deleting the audio whether the original stays', async () => {
    vi.mocked(listSessions).mockResolvedValue([withZip])
    render(<SessionsList />)
    await userEvent.click(await screen.findByRole('button', { name: /Delete audio/ }))
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/Session 1\.zip\) stays.*not in it can't be recovered/))
    cleanup()
    vi.mocked(listSessions).mockResolvedValue([{ ...withZip, originals: undefined }])
    render(<SessionsList />)
    await userEvent.click(await screen.findByRole('button', { name: /Delete audio/ }))
    expect(ask).toHaveBeenLastCalledWith(expect.stringContaining("can't be recovered"))
    expect(screen.queryByText('Original upload:')).toBeNull()
  })
})

describe('how long a recording is', () => {
  const upload = (utterances: { startedAtMs: number; endedAtMs: number }[]) =>
    ({
      startedAt: '2030-01-01T10:00:00Z',
      endedAt: '2030-01-01T11:53:00Z',
      participants: [{ discordUserId: 'PC-Alpha', utterances }],
    }) as unknown as SessionManifest

  it('is read from its audio, not from when it was added', () => {
    expect(recordingMs(upload([{ startedAtMs: 0, endedAtMs: 100_000 }, { startedAtMs: 100_000, endedAtMs: 180_000 }]))).toBe(180_000)
  })

  it('falls back to the times kept when there is no audio listed', () => {
    expect(recordingMs(upload([]))).toBe(113 * 60_000)
  })
})
