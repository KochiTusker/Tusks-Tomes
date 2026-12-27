// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { recordSpend, startRunSpend } from '@shared/engine/providers/spendMeter'
import type { CurrentRun } from '@/features/pipeline'
import type { JobSummary } from '@shared/contracts/jobs'
import type { UploadStage } from '@/features/transcription'
import { HomePage } from './DeskHome'

const RUN: CurrentRun = { stage: 'empty', campaign: 'Place-Alpha', sessionNumber: 16, missing: false, questions: 0, savedId: null, serverRunId: null, startNext: null }
const PAUSED = {
  runId: 'run-1',
  schemaVersion: 2,
  pausedAt: '2026-01-01T10:00:00.000Z',
  pausedReason: 'user',
  campaign: 'Place-Alpha',
  sessionNumber: 14,
  progress: { phase: 3, chunkIndex: 1, totalChunks: 4 },
}
const session = (n: number, more = {}) => ({
  id: `s${n}`,
  createdAt: '2026-01-01T10:00:00.000Z',
  campaign: 'Place-Alpha',
  sessionNumber: n,
  hasChronicle: true,
  hasGroundedTranscript: true,
  ...more,
})

let answers: Record<string, unknown>
beforeEach(() => {
  localStorage.clear()
  answers = {
    '/api/providers': { configured: ['claudeCode'], claudeCode: { hasKey: true }, gemini: {}, openrouter: {} },
    '/api/runs': { runs: [] },
    '/api/chronicle-library': { chronicles: [] },
    '/api/vault/pair': { paired: false, source: 'none' },
    '/api/lore/status': { found: false, source: 'none' },
    '/api/input-folder': {},
    '/api/lore/documents': { found: true, loreRoot: '/lore', documents: [] },
  }
  vi.stubGlobal('fetch', async (url: string) => {
    const body = answers[String(url)]
    return new Response(JSON.stringify(body ?? {}), { status: body ? 200 : 500, headers: { 'content-type': 'application/json' } })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(run: Partial<CurrentRun> = {}, upload: UploadStage = 'none', connection: string | null = 'Claude Code', transcribes = true, jobs: JobSummary[] = []) {
  const on = { onAdd: vi.fn(), onChronicle: vi.fn(), onRun: vi.fn(), onSession: vi.fn(), onDice: vi.fn(), onLibrary: vi.fn(), onCampaign: vi.fn(), onSettings: vi.fn() }
  render(<HomePage run={{ ...RUN, ...run }} jobs={jobs} upload={upload} transcribes={transcribes} connection={connection} {...on} />)
  return on
}
const lead = () => document.querySelector<HTMLElement>('.desk-card[data-lead]')!
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))

describe('the main action on Home', () => {
  it.each<[string, Partial<CurrentRun>, UploadStage, string, string, 'onAdd' | 'onChronicle']>([
    ['nothing in hand', {}, 'none', 'Played this week? Add the session', 'Add a session', 'onAdd'],
    ['a transcript loaded', { stage: 'loaded' }, 'none', 'Place-Alpha, session 16 is ready to write', 'Carry on', 'onChronicle'],
    ['a run going', { stage: 'writing' }, 'none', 'Place-Alpha, session 16 is being written', 'See progress', 'onChronicle'],
    ['a run going, and another recording added', { stage: 'writing' }, 'adding', 'Place-Alpha, session 16 is being written', 'See progress', 'onChronicle'],
    ['one question', { stage: 'questions', questions: 1 }, 'none', 'Tomes has 1 question for you', 'Answer', 'onChronicle'],
    ['an audit with nothing to ask', { stage: 'questions' }, 'none', 'Place-Alpha, session 16 is ready for its next step', 'Carry on', 'onChronicle'],
    ['outputs to choose', { stage: 'choosing' }, 'none', 'What should Tomes write for Place-Alpha, session 16?', 'Choose', 'onChronicle'],
    ['a run that stopped', { stage: 'stopped' }, 'none', 'Place-Alpha, session 16 stopped before it finished', 'See what happened', 'onChronicle'],
    ['a finished run', { stage: 'done' }, 'none', 'Place-Alpha, session 16 is ready to read', 'Read it', 'onChronicle'],
    ['a finished run with a part missing', { stage: 'done', missing: true }, 'none', 'Place-Alpha, session 16 is written, but part of it is missing', 'Read it', 'onChronicle'],
    ['a recording part way in', {}, 'adding', 'You have started adding a recording', 'Carry on', 'onAdd'],
    ['a recording being transcribed after a finished run', { stage: 'done' }, 'transcribing', 'Your recording is being turned into text', 'See progress', 'onAdd'],
    ['a transcription that stopped', {}, 'stopped', 'Turning your recording into text stopped', 'See what happened', 'onAdd'],
    ['a new transcript', {}, 'ready', 'Your transcript is ready', 'Carry on', 'onAdd'],
    ['no campaign name', { stage: 'loaded', campaign: ' ' }, 'none', 'Session 16 is ready to write', 'Carry on', 'onChronicle'],
  ])('%s', async (_name, run, upload, title, button, leadsTo) => {
    const on = show(run, upload)
    expect(within(lead()).getByRole('heading').textContent).toBe(title)
    expect(document.querySelectorAll('[data-go]')).toHaveLength(1)
    await userEvent.click(within(lead()).getByRole('button', { name: button }))
    expect(on[leadsTo]).toHaveBeenCalledTimes(1)
  })

  it('moves on from a finished session only once it is in the library', async () => {
    show({ stage: 'done' })
    expect(screen.queryByRole('button', { name: 'Add the next session' })).toBeNull()
    cleanup()
    const startNext = vi.fn()
    const on = show({ stage: 'done', startNext })
    await press('Add the next session')
    expect(startNext).toHaveBeenCalledTimes(1)
    expect(on.onAdd).toHaveBeenCalledTimes(1)
  })

  it('asks for an AI first when there is none', async () => {
    answers['/api/providers'] = { configured: [] }
    show({}, 'none', null)
    await screen.findByRole('heading', { name: 'Connect an AI to start' })
    expect(screen.getByText('Nothing connected')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a session' })).toBeTruthy()
    cleanup()
    // Without transcription there is nothing to do on that page yet.
    const on = show({}, 'none', null, false)
    await userEvent.click(await screen.findByRole('button', { name: 'Add an API key yourself' }))
    expect(on.onSettings).toHaveBeenCalledWith('ai')
    expect(screen.queryByRole('button', { name: 'Add a session' })).toBeNull()
  })

  it.each<[string, Partial<CurrentRun>, UploadStage]>([
    ['a recording part way in', {}, 'adding'],
    ['a new transcript', {}, 'ready'],
    ['a transcript loaded', { stage: 'loaded' }, 'none'],
  ])('keeps set-up in reach without an AI: %s', async (_name, run, upload) => {
    answers['/api/providers'] = { configured: [] }
    show(run, upload, null)
    await screen.findByRole('button', { name: "Set up Tusk's Tomes" })
    expect(within(lead()).getByRole('button', { name: 'Carry on' })).toBeTruthy()
    cleanup()
    answers['/api/providers'] = { configured: ['claudeCode'], claudeCode: { hasKey: true }, gemini: {}, openrouter: {} }
    show(run, upload)
    await waitFor(() => expect(screen.queryByRole('button', { name: "Set up Tusk's Tomes" })).toBeNull())
  })

  it('says a chronicle is finished when only a later step stopped', async () => {
    const on = show({ stage: 'stopped', savedId: 's16' })
    expect(within(lead()).getByRole('heading').textContent).toBe('Place-Alpha, session 16 is written, but a later step stopped')
    await press('Read it')
    expect(on.onSession).toHaveBeenCalledWith('s16')
  })
})

describe('a run Tomes goes on with by itself', () => {
  const job = (over: Partial<JobSummary> = {}): JobSummary => ({
    id: 'job-a', kind: 'chronicle', chronicleId: null, state: 'running', phase: 'phase3_chronicle', done: 2, total: 8, startedAt: null,
    updatedAt: '2030-01-01T00:00:00Z', campaign: 'Place-Alpha', sessionNumber: 4, questions: 0, held: false,
    reason: null, resetsAt: null, spentUsd: 0, limitUsd: null, toCheck: false, ...over,
  })
  const showJobs = (jobs: JobSummary[], run: Partial<CurrentRun> = {}, upload: UploadStage = 'none') =>
    show(run, upload, 'Claude Code', true, jobs)

  it.each<[string, Partial<JobSummary>, string, string, string]>([
    ['writing', {}, 'Place-Alpha, session 4 is being written', 'Writing the chronicle, part 3 of 8. You can close this page', 'See progress'],
    ['asking', { state: 'waiting-for-answers', questions: 2 }, 'Tomes has 2 questions for you', 'About Place-Alpha, session 4', 'Answer'],
    ['at its limit', { state: 'paused', reason: 'spending-limit' }, 'Place-Alpha, session 4 is waiting to carry on', 'Paused at the spending limit', 'Carry on'],
    ['cut off', { state: 'interrupted' }, 'Place-Alpha, session 4 is waiting to carry on', 'Stopped when Tomes closed', 'Carry on'],
    ['next', { state: 'queued' }, 'Place-Alpha, session 4 is next in line', 'Starts when the run before it finishes', 'See progress'],
  ])('leads while it is %s', async (_, over, title, text, button) => {
    const on = showJobs([job(over)], { stage: 'loaded' })
    expect(within(lead()).getByRole('heading').textContent).toBe(title)
    expect(lead().textContent).toContain(text)
    await press(button)
    expect(on.onRun).toHaveBeenCalledWith('job-a')
  })

  it.each(['done', 'stopped'] as const)('leaves the main button alone once it is %s', (state) => {
    showJobs([job({ state })])
    expect(within(lead()).getByRole('button').textContent).toBe('Add a session')
    // One nobody has read yet, or was stopped, is named under it.
    expect(screen.getByRole('heading', { name: 'Waiting for you' })).toBeTruthy()
  })

  it('says a session was stopped, until that session is run again', async () => {
    const on = showJobs([job({ state: 'stopped' })])
    await press('Place-Alpha, session 4 was stopped. Resume or remove it')
    expect(on.onRun).toHaveBeenCalledWith('job-a')
    cleanup()
    showJobs([job({ state: 'stopped' }), job({ id: 'job-b', state: 'done' })])
    expect(screen.queryByText(/was stopped/)).toBeNull()
  })

  it("comes after this page's own run, and still says it waits", async () => {
    const on = showJobs([job({ state: 'interrupted' })], { stage: 'writing' })
    expect(within(lead()).getByRole('heading').textContent).toBe('Place-Alpha, session 16 is being written')
    await press('Place-Alpha, session 4. Stopped when Tomes closed')
    expect(on.onRun).toHaveBeenCalledWith('job-a')
  })

  it.each<[string, Partial<CurrentRun>, UploadStage, string | RegExp, 'onAdd' | 'onChronicle']>([
    ['a transcript loaded', { stage: 'loaded' }, 'none', 'Place-Alpha, session 16 is ready to write', 'onChronicle'],
    ['a finished chronicle', { stage: 'done' }, 'none', 'Place-Alpha, session 16 is ready to read', 'onChronicle'],
    ['a recording turned into text', {}, 'ready', 'A transcript is ready to be written up', 'onAdd'],
    ['a recording that stopped', {}, 'stopped', /^Turning your recording into text stopped/, 'onAdd'],
    ['a recording half added', {}, 'adding', /^You have started adding a recording/, 'onAdd'],
    ['a recording being turned into text', {}, 'transcribing', /^Also under way.*turned into text/, 'onAdd'],
  ])('still shows %s beside it', async (_, run, upload, name, goes) => {
    const on = showJobs([job()], run, upload)
    await press(name)
    expect(on[goes]).toHaveBeenCalledTimes(1)
  })

  it('names a chronicle that finished behind another, until it has been looked at', async () => {
    const jobs = [job({ id: 'job-b', sessionNumber: 5, state: 'done' }), job()]
    const on = showJobs(jobs, { stage: 'done', serverRunId: 'job-read' })
    await press('Place-Alpha, session 5 is ready to read')
    expect(on.onRun).toHaveBeenCalledWith('job-b')
    cleanup()
    showJobs([job({ id: 'job-b', sessionNumber: 5, state: 'done', toCheck: true })], { stage: 'done', missing: true, serverRunId: 'job-read' })
    expect(screen.queryByText(/ready to read/)).toBeNull()
    expect(screen.getByText('Place-Alpha, session 5. Finished, with something to check')).toBeTruthy()
    cleanup()
    localStorage.setItem('server_runs_looked_at', JSON.stringify(['job-b', 'job-read']))
    showJobs(jobs, { stage: 'done', serverRunId: 'job-read' })
    expect(screen.queryByText(/ready to read/)).toBeNull()
    localStorage.removeItem('server_runs_looked_at')
  })

  it('leaves room to add another session, clearing a finished one that is saved', async () => {
    const on = showJobs([job({ state: 'paused', reason: 'quota' })])
    await press('Add another session')
    expect(on.onAdd).toHaveBeenCalledTimes(1)
    cleanup()
    showJobs([job()], { stage: 'done' })
    expect(screen.queryByRole('button', { name: 'Add another session' })).toBeNull()
    cleanup()
    const startNext = vi.fn()
    showJobs([job()], { stage: 'done', startNext })
    await press('Add another session')
    expect(startNext).toHaveBeenCalledTimes(1)
  })

  it('says what this run cost while it waits, never what the one before did', () => {
    startRunSpend(null)
    recordSpend('openrouter', 'a/b', { inputTokens: 1, outputTokens: 1, costUsd: 9 })
    showJobs([job({ state: 'paused', reason: 'spending-limit', spentUsd: 0.5, limitUsd: 0.5 })])
    expect(screen.getByRole('button', { name: /^This run so far.*\$0\.50/ })).toBeTruthy()
    expect(screen.queryByText('Last run')).toBeNull()
  })

  it('lists the others, those that need somebody apart from those that do not', async () => {
    showJobs([
      job({ id: 'b', sessionNumber: 5, state: 'paused', reason: 'quota' }),
      job({ id: 'c', sessionNumber: 6, state: 'queued' }),
      job({ spentUsd: 0.12, limitUsd: 1 }),
    ])
    const waiting = screen.getByRole('heading', { name: 'Waiting for you' }).closest('.desk-card')!
    expect(waiting.textContent).toContain('session 5. Paused: your allowance is used up')
    expect(waiting.textContent).not.toContain('session 6')
    expect(screen.getByRole('button', { name: /^Next in line.*session 6/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^This run so far.*\$0\.12/ })).toBeTruthy()
  })
})

describe('Waiting for you', () => {
  const waiting = () => screen.queryByRole('heading', { name: 'Waiting for you' })

  it('is not there when nothing waits', async () => {
    show()
    await screen.findByText('Choose your notes folder')
    expect(waiting()).toBeNull()
  })

  it('carries a paused run on, making way for it when a finished one is saved', async () => {
    answers['/api/runs'] = { runs: [PAUSED] }
    const startNext = vi.fn()
    const on = show({ stage: 'done', startNext })
    await userEvent.click(await screen.findByRole('button', { name: 'Place-Alpha, session 14 is paused. Carry on' }))
    expect(startNext).toHaveBeenCalledTimes(1)
    expect(on.onChronicle).toHaveBeenCalledTimes(1)
  })

  it('does not offer to carry on a run paused in an older Tomes', async () => {
    answers['/api/runs'] = { runs: [{ ...PAUSED, schemaVersion: 1 }] }
    show()
    expect(await screen.findByRole('button', { name: /session 14 was paused in an older Tomes and can't be carried on/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /is paused\. Carry on/ })).toBeNull()
  })

  it.each<[string, Partial<CurrentRun>]>([
    ['while another run is going', { stage: 'writing' }],
    ['while a finished one is not saved yet', { stage: 'done' }],
    ['when it is the one that has just stopped', { stage: 'stopped', sessionNumber: 14 }],
  ])('leaves a paused run out %s', async (_name, run) => {
    answers['/api/runs'] = { runs: [PAUSED] }
    answers['/api/chronicle-library'] = { chronicles: [session(3)] }
    show(run)
    await screen.findByRole('heading', { name: 'Latest sessions' })
    expect(waiting()).toBeNull()
  })

  it('keeps a new transcript in sight behind a finished chronicle', async () => {
    const on = show({ stage: 'done' }, 'ready')
    await press('A transcript is ready to be written up')
    expect(on.onAdd).toHaveBeenCalledTimes(1)
  })

  const dice = (review: number) => ({ id: 'dice-1', savedAt: '2026-01-02T10:00:00.000Z', startedAt: null, chronicleIds: ['s3'], foundrySessions: ['f'], counted: 4, review })
  it('names the session whose dice wait, opens it at them, and can stop asking for good', async () => {
    answers['/api/settings'] = { sessionRolls: true }
    answers['/api/session-rolls'] = { evenings: [dice(2)] }
    answers['/api/chronicle-library'] = { chronicles: [session(3)] }
    const on = show()
    await userEvent.click(await screen.findByRole('button', { name: 'Place-Alpha, session 3 has 2 dice turns only you can settle' }))
    expect(on.onSession).toHaveBeenCalledWith('s3', 'dice')
    await press("Don't remind me about the dice")
    expect(waiting()).toBeNull()
    cleanup()
    show()
    await screen.findByRole('heading', { name: 'Latest sessions' })
    expect(waiting()).toBeNull()
  })

  it('says how many sessions came over from Foundry, and opens the page they are read on', async () => {
    const came = (id: string, more = {}) => ({ id, digest: id, state: 'waiting', test: false, ...more })
    answers['/api/settings'] = { sessionRolls: true }
    answers['/api/foundry/received'] = { sessions: [came('a'), came('b'), came('c', { test: true }), came('d', { state: 'done' })] }
    const on = show()
    await userEvent.click(await screen.findByRole('button', { name: '2 sessions came over from Foundry. Read the dice' }))
    expect(on.onDice).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['settled', { sessionRolls: true }, 0],
    ['switched off', { sessionRolls: false }, 2],
  ])('says nothing of dice that are %s', async (_name, settings, review) => {
    answers['/api/settings'] = settings
    answers['/api/session-rolls'] = { evenings: [dice(review)] }
    answers['/api/chronicle-library'] = { chronicles: [session(3)] }
    show()
    await screen.findByRole('heading', { name: 'Latest sessions' })
    expect(waiting()).toBeNull()
  })
})

describe('Latest sessions', () => {
  it('shows four, leaves out empty ones, and opens the one pressed', async () => {
    answers['/api/chronicle-library'] = {
      chronicles: [session(9, { hasChronicle: false, hasGroundedTranscript: false }), ...[8, 7, 6, 5, 4].map((n) => session(n))],
    }
    const on = show()
    const card = (await screen.findByRole('heading', { name: 'Latest sessions' })).parentElement!
    expect(within(card).getAllByRole('listitem').map((li) => li.textContent?.match(/session (\d)/)?.[1])).toEqual(['8', '7', '6', '5'])
    await press(/session 7/)
    expect(on.onSession).toHaveBeenCalledWith('s7')
    await press('See all in Library')
    expect(on.onLibrary).toHaveBeenCalledTimes(1)
  })

  it('gives the day each was played, or saved while nobody has said', async () => {
    answers['/api/chronicle-library'] = { chronicles: [session(8, { playedOn: '2025-11-13' }), session(7)] }
    show()
    const card = (await screen.findByRole('heading', { name: 'Latest sessions' })).parentElement!
    const days = within(card).getAllByRole('listitem').map((li) => li.textContent)
    expect(days[0]).toMatch(/November.*2025/)
    expect(days[1]).toMatch(/January.*2026/)
  })

  it('says so when they cannot be read', async () => {
    delete answers['/api/chronicle-library']
    show()
    expect(await screen.findByText(/couldn't be read just now/)).toBeTruthy()
  })
})

describe('How things stand', () => {
  const rows = () => [...document.querySelectorAll('.desk-rows .desk-quiet:first-child')].map((el) => el.textContent)

  it('shows only what there is, and names the folder by its last part', async () => {
    answers['/api/lore/status'] = { found: true, loreRoot: 'C:\\Stories\\Place-Alpha', source: 'chosen' }
    const on = show()
    expect((await screen.findByText('Place-Alpha')).title).toBe('C:\\Stories\\Place-Alpha')
    expect(rows()).toEqual(['Lore', 'Written by', 'Kept in'])
    await press(/^Kept in/)
    expect(on.onSettings).toHaveBeenCalledWith('storage')
  })

  it('says when work is only in Docker, and asks for a second copy only once there is work to lose', async () => {
    const inside = { copyFolder: '', copyFolderBefore: '', notesFolder: '', outputFolder: '', savedFolder: '', startLine: '' }
    answers['/api/lore/status'] = { found: true, loreRoot: '/tomes/Tusks-Lore', source: 'env', inside }
    answers['/api/backup/status'] = { inside, on: false, overdue: false, problem: null, lastFinishedAt: null, running: null }
    show()
    expect(await screen.findByText('Only in Docker')).toBeTruthy()
    expect(screen.queryByText(/Keep a second copy/)).toBeNull()
    cleanup()
    answers['/api/chronicle-library'] = { chronicles: [session(1)] }
    const on = show()
    await userEvent.click(await screen.findByText(/Your work is only inside Docker/))
    expect(on.onSettings).toHaveBeenCalledWith('storage')
    cleanup()
    answers['/api/backup/status'] = { inside: { ...inside, copyFolder: '/copies' }, on: true, overdue: false, problem: null, lastFinishedAt: new Date().toISOString(), running: null }
    show()
    expect(await screen.findByText(/Docker, copied just now/)).toBeTruthy()
    expect(screen.queryByText(/only inside Docker/)).toBeNull()
  })

  it('shows the link with Vault once there is one', async () => {
    answers['/api/vault/pair'] = { paired: true, source: 'env' }
    show()
    expect(await screen.findByText('Linked')).toBeTruthy()
  })

  const usage = { inputTokens: 1000, outputTokens: 100, cachedInputTokens: 0, thinkingTokens: 0 }
  it('shows a cost only when a run was charged for, and says when it is worked out', async () => {
    startRunSpend(null)
    recordSpend('claudeCode', 'sonnet', usage)
    show()
    await screen.findByText('Choose your notes folder')
    expect(rows()).not.toContain('Last run')
    cleanup()
    recordSpend('openrouter', 'a/b', { ...usage, costUsd: 0.38 })
    show()
    expect((await waitFor(() => screen.getByRole('button', { name: /^Last run/ }))).textContent).toBe('Last run$0.38')
    cleanup()
    // Google reports tokens, not money.
    recordSpend('gemini', 'gemini-2.5-pro', usage)
    show()
    expect(screen.getByRole('button', { name: /^Last run/ }).textContent).toMatch(/^Last runAbout \$0\.\d+$/)
  })
})
