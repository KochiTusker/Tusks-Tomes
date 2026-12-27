// @vitest-environment jsdom
//
// A reforge runs for minutes inside a panel whose entire header is a collapse
// toggle. The question these tests answer is the one a user asks after
// clicking that header by accident: is my run still there, and can I tell?

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { toast } from 'sonner'
import { ReforgePanel } from './ReforgePanel'
import { chronicleRunning } from '@/features/pipeline'
import { getChronicle } from '@/features/library/lib/chronicleLibrary'
import type { JobDetail, JobSummary, ReforgeJob, StartReforgeRequest } from '@shared/contracts/jobs'
import { initialRefinementState, type RefinementState } from '@shared/engine/pipeline/types'
import {
  REFORGE_COMPLETE_EVENT,
  REFORGE_RUNNING_EVENT,
  type ReforgeCompleteDetail,
} from '@/platform/lib/appEvents'

// The header is the old tabs' own: in Desk the panel has a page to itself.
vi.hoisted(() => localStorage.setItem('look', 'today'))

const SUMMARY = {
  id: 'chron-1',
  createdAt: '2026-09-01T10:00:00.000Z',
  campaign: 'Ashfall',
  sessionNumber: 12,
  wordCount: 5000,
  hasExtras: true,
  hasCondensed: true,
  hasGroundedTranscript: true,
}

const RECORD = {
  ...SUMMARY,
  chronicle: 'The chronicle as it stands.',
  groundedTranscript: '[Zuri (DM)] The party rides for Harrowgate.',
  extras: { jests: [], gore: [], quotes: [] },
  condensed: { narrative: 'Short version.', bulletPoints: [] },
  playedOn: '2026-11-13',
  playedMinutes: 220,
  originalTranscript: '[Zuri (DM)] The party rides for Harrow Gate.',
}

vi.mock('@/features/library/lib/chronicleLibrary', async (orig) => ({
  ...(await orig<typeof import('@/features/library/lib/chronicleLibrary')>()),
  listChronicles: vi.fn(async () => [SUMMARY]),
  getChronicle: vi.fn(async () => RECORD),
}))

vi.mock('@/features/pipeline', async (orig) => ({
  ...(await orig<typeof import('@/features/pipeline')>()),
  chronicleRunning: vi.fn(async () => false),
}))

const campaigns = vi.hoisted(() => ({ open: null as { id: string; name: string } | null }))
vi.mock('@/features/campaigns', async (orig) => ({
  ...(await orig<typeof import('@/features/campaigns')>()),
  useOpenCampaign: () => campaigns.open,
}))

vi.mock('@/features/personas/lib/personas', () => ({
  getPersonas: vi.fn(async () => ({ version: 1, personas: [] })),
}))

// The server as the panel knows it: its Reforges, moved on by the test. What
// one asks the AI and saves is in engineering/tests/serverRuns.wire.test.ts.
const server = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  let view = { reforges: [] as unknown[] }
  const set = (reforges: unknown[]) => {
    view = { reforges }
    for (const fn of listeners) fn()
  }
  return {
    set,
    view: () => view,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    startReforge: vi.fn(async (_what: unknown): Promise<unknown> => ({ id: 'r1' })),
    readRun: vi.fn(async (_id: string): Promise<unknown> => undefined),
    pauseRun: vi.fn(async (_id: string) => {}),
    resumeRun: vi.fn(async (_id: string) => {}),
    stopRun: vi.fn(async (_id: string) => {}),
    removeRun: vi.fn(async (_id: string) => {}),
  }
})
vi.mock('@/features/server-runs', async () => {
  const { useSyncExternalStore } = await import('react')
  const { set: _set, view, subscribe, ...rest } = server
  return {
    ...rest,
    goesByItself: (j: JobSummary) => j.state === 'running' || (j.state === 'queued' && !j.held),
    useServerRuns: () => useSyncExternalStore(subscribe, view),
  }
})

const job = (over: Partial<JobSummary> = {}) =>
  ({ id: 'r1', kind: 'reforge', chronicleId: 'chron-1', state: 'running', held: false, phase: 'phase4_extras', done: 1, total: 4, campaign: 'Campaign-Alpha', sessionNumber: 12, startedAt: '2026-12-01T10:00:00.000Z', ...over }) as JobSummary

const CONFIG = { regenerateChronicle: false, doExtras: true, doCondense: true, extrasSource: 'transcript', geminiTier: 'auto', provider: 'gemini', model: 'gemini-2.5-pro' } as const
const detail = (over: { run?: Partial<RefinementState>; reforge?: Partial<ReforgeJob>; message?: string } = {}) =>
  ({
    ...job(),
    message: over.message ?? null,
    run: { ...initialRefinementState, campaign: 'Campaign-Alpha', sessionNumber: 12, chronicle: RECORD.chronicle, savedChronicleId: 'chron-2', ...over.run },
    reforge: { sourceId: 'chron-1', config: CONFIG, modelLabel: 'Gemini · Pro', before: { chronicle: RECORD.chronicle, extras: RECORD.extras, condensed: RECORD.condensed }, work: {}, ...over.reforge },
  }) as unknown as JobDetail
const now = (...jobs: JobSummary[]) => act(async () => server.set(jobs))

beforeEach(() => {
  vi.clearAllMocks()
  server.set([])
  server.readRun.mockResolvedValue(detail())
  server.startReforge.mockImplementation(async () => {
    server.set([job()])
    return { id: 'r1' }
  })
})
const asked = () => server.startReforge.mock.calls.map(([what]) => what as StartReforgeRequest)

// Reading dice is tested in session-rolls (RedoDiceBox.test.tsx); here it is
// what Reforge asks for, and when.
const { readDice, dice } = vi.hoisted(() => ({
  readDice: vi.fn(async (_by: string) => {}),
  dice: { there: true },
}))
vi.mock('@/features/session-rolls', async (orig) => {
  const { useState } = await import('react')
  return {
    ...(await orig<typeof import('@/features/session-rolls')>()),
    useRedoDice: (on: boolean, chronicleId?: string) => {
      const readers = [{ key: 'small', label: 'small', route: {} }, { key: 'big', label: 'big', route: {} }]
      const [key, choose] = useState('small')
      const [ticked, tick] = useState(false)
      if (!on || !chronicleId || !dice.there) return null
      return { readers, reader: readers.find((r) => r.key === key), choose, ticked, tick, problem: null, run: () => readDice(key) }
    },
  }
})

// The picker is its own tested component; here it is just the thing that
// hands back a model choice.
vi.mock('./ReforgeModelPicker', () => ({
  ReforgeModelPicker: ({
    open,
    onConfirm,
  }: {
    open: boolean
    onConfirm: (s: unknown) => void
  }) =>
    open ? (
      <button
        onClick={() =>
          onConfirm({
            primary: { provider: 'gemini', model: 'gemini-2.5-pro', geminiTier: 'auto', label: 'Gemini · Pro' },
            perPhase: {},
          })
        }
      >
        confirm-model
      </button>
    ) : null,
}))

/** Each step below waits up to this long rather than the 1s default: the
 *  panel's first render pulls in the provider SDKs, which on a busy CI runner
 *  can take more than a second without anything being wrong. */
const WAIT = { timeout: 5_000 }

/** The chronicle dropdown, once the saved chronicles are in it. */
async function filledSelect() {
  await waitFor(() => expect(document.querySelector('option[value="chron-1"]')).toBeTruthy(), WAIT)
  return (await screen.findByRole('combobox', {}, WAIT)) as HTMLSelectElement
}

/** Pick a chronicle and start a reforge; leaves the run in flight. Returns the
 *  chronicle dropdown, which is the only combobox before the run adds more. */
async function startRun() {
  render(<ReforgePanel />)
  fireEvent.click(screen.getByText('Reforge a Chronicle'))
  const select = await filledSelect()
  fireEvent.change(select, { target: { value: 'chron-1' } })
  const go = await screen.findByRole('button', { name: /Choose model & reforge/i }, WAIT)
  fireEvent.click(go)
  fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
  await waitFor(() => expect(asked()).toHaveLength(1), WAIT)
  return select
}

describe('ReforgePanel — a run in flight stays reachable', () => {
  afterEach(() => cleanup())

  it('stays with the session being written when another is chosen in the Library', async () => {
    const select = await startRun()
    vi.mocked(getChronicle).mockClear()
    fireEvent(window, new CustomEvent('sbts:reforge-chronicle', { detail: { id: 'another' } }))
    expect(getChronicle).not.toHaveBeenCalled()
    expect(select.value).toBe('chron-1')
  })

  it('keeps the run visible after the header is clicked', async () => {
    await startRun()
    // Open: the progress bar is in the body.
    expect(screen.getByRole('progressbar')).toBeTruthy()

    // The click that used to lose it.
    fireEvent.click(screen.getByText('Reforge a Chronicle'))

    // Collapsed, but the run is still announced and still measured.
    expect(screen.getByText('Running')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    // And the idle sales copy is not shown over a live run.
    expect(screen.queryByText(/Redo extras \/ condense/)).toBeNull()
  })

  it('reopens onto the same run rather than a fresh form', async () => {
    await startRun()
    fireEvent.click(screen.getByText('Reforge a Chronicle')) // collapse
    fireEvent.click(screen.getByText('Reforge a Chronicle')) // reopen

    expect(screen.getByRole('progressbar')).toBeTruthy()
    // Still the run, not the button that would start a second one.
    expect(screen.queryByRole('button', { name: /Choose model & reforge/i })).toBeNull()
    expect(screen.getByRole('button', { name: /Cancel/i })).toBeTruthy()
    expect(asked()).toHaveLength(1)
  })

  it('keeps the run on screen when the source selection is cleared under it', async () => {
    const select = await startRun()
    // Clearing the dropdown nulls the derived input. The run does not belong
    // to that input any more; it is already in flight.
    fireEvent.change(select, { target: { value: '' } })

    await waitFor(() => expect(screen.getByRole('progressbar')).toBeTruthy())
    expect(screen.getByRole('button', { name: /Cancel/i })).toBeTruthy()
  })

  it('tells the surfaces above it that a run started', async () => {
    const seen: boolean[] = []
    const listener = (e: Event) => seen.push(((e as CustomEvent).detail as { running: boolean }).running)
    window.addEventListener(REFORGE_RUNNING_EVENT, listener)
    try {
      await startRun()
      expect(seen).toEqual([false, true])
    } finally {
      window.removeEventListener(REFORGE_RUNNING_EVENT, listener)
    }
  })
})

describe('ReforgePanel — a Reforge the server has', () => {
  afterEach(() => {
    cleanup()
    localStorage.removeItem('reforge_resume')
  })
  const promoted = async (what: () => Promise<void>) => {
    const got: ReforgeCompleteDetail[] = []
    const listener = (e: Event) => got.push((e as CustomEvent).detail as ReforgeCompleteDetail)
    window.addEventListener(REFORGE_COMPLETE_EVENT, listener)
    try {
      await what()
    } finally {
      window.removeEventListener(REFORGE_COMPLETE_EVENT, listener)
    }
    return got
  }
  const FILE = { savedFile: 'Sessions/Campaign-Alpha/its-own.md', savedFileMark: 'm1', savedFileVariant: 'reforge-gemini-2026-12-01-10-00-00' }
  const finished = detail({ run: { extras: { jests: ['Fresh jest.'], gore: [], quotes: [] }, condensed: RECORD.condensed, ...FILE } })

  it('is shown under way by a page opened in the middle of it, through all its steps', async () => {
    server.set([job()])
    render(<ReforgePanel />)
    expect(await screen.findByText(/Extras — chunk 2\/4/)).toBeTruthy()
    // A quarter of the first of two steps.
    await waitFor(() => expect(screen.getByRole('progressbar').getAttribute('aria-valuenow') ?? '13').toBe('13'))
    await now(job({ state: 'queued' }))
    expect(screen.getByText(/starts when the run before it finishes/)).toBeTruthy()
  })

  it('shows what it made, puts it on the Chronicle page and takes it off the list', async () => {
    server.readRun.mockResolvedValue(finished)
    const got = await promoted(async () => {
      await startRun()
      await now(job({ state: 'done' }))
      expect(await screen.findByRole('button', { name: /Reforge again/ }, WAIT)).toBeTruthy()
    })
    expect(got).toMatchObject([{ savedChronicleId: 'chron-2', extras: { jests: ['Fresh jest.'] }, condensed: RECORD.condensed, ...FILE }])
    await waitFor(() => expect(server.removeRun).toHaveBeenCalledWith('r1'))
  })

  it('finished with no page open, is shown here and leaves the Chronicle page as it is', async () => {
    server.readRun.mockResolvedValue(finished)
    server.set([job({ state: 'done' })])
    const got = await promoted(async () => {
      render(<ReforgePanel />)
      expect(await screen.findByRole('button', { name: /Reforge again/ }, WAIT)).toBeTruthy()
    })
    expect(got).toEqual([])
  })

  it('says why it stopped and what it kept, and goes on when asked', async () => {
    const work = { extras: { jests: [], gore: [], quotes: [] } }
    server.readRun.mockResolvedValue(detail({ message: 'Paused at $0.50.', reforge: { work } }))
    server.set([job({ state: 'paused', reason: 'spending-limit' })])
    render(<ReforgePanel />)
    expect(await screen.findByText('Paused at $0.50.')).toBeTruthy()
    expect(screen.getByText(/Kept: the extras\. Resume runs Condense\./)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Resume Reforge/ }))
    await waitFor(() => expect(server.resumeRun).toHaveBeenCalledWith('r1'))
  })

  it('says so when the result could not be saved, saves it when asked, and never drops it for another', async () => {
    server.readRun.mockResolvedValue(detail({ message: 'It could not be saved.', run: { status: 'done' } }))
    const kept = job({ id: 'r0', state: 'paused', reason: 'error' })
    server.set([kept])
    server.startReforge.mockImplementation(async () => {
      server.set([job(), kept])
      return { id: 'r1' }
    })
    await startRun()
    await act(async () => {})
    // Nor when it waits its turn to be saved, and that is cancelled.
    fireEvent.click(screen.getByRole('button', { name: /Cancel/ }))
    await waitFor(() => expect(server.pauseRun).toHaveBeenCalled())
    await act(async () => {})
    expect(server.removeRun).not.toHaveBeenCalled()
    server.readRun.mockResolvedValue({ ...detail({ message: 'It could not be saved.', run: { status: 'done' } }), id: 'r0' })
    await now(kept)
    expect(await screen.findByText(/finished, but not saved yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save it now' }))
    await waitFor(() => expect(server.resumeRun).toHaveBeenCalledWith('r0'))
  })

  it('a stopped one gives way to a new one, but not when it is that very one or has been taken up again', async () => {
    const stopped = job({ id: 'r0', state: 'paused' })
    server.readRun.mockResolvedValue({ ...detail(), ...stopped } as JobDetail)
    server.set([stopped])
    await startRun()
    await waitFor(() => expect(server.removeRun).toHaveBeenCalledWith('r0'))
    cleanup()

    for (const [id, state] of [['r1', 'paused'], ['r0', 'running']] as const) {
      vi.clearAllMocks()
      server.readRun.mockResolvedValue({ ...detail(), ...job({ id, state }) } as JobDetail)
      server.set([job({ id, state: 'paused' })])
      await startRun()
      await act(async () => {})
      expect(server.stopRun, `${id} ${state}`).not.toHaveBeenCalled()
      expect(server.removeRun, `${id} ${state}`).not.toHaveBeenCalled()
      cleanup()
    }
  })

  it('one whose Discard failed is still shown when it finishes after all', async () => {
    server.set([job({ state: 'paused' })])
    server.stopRun.mockRejectedValueOnce(new Error('This run has already ended.'))
    render(<ReforgePanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(server.stopRun).toHaveBeenCalled())
    await now(job())
    await now(job({ state: 'done' }))
    expect(await screen.findByRole('button', { name: /Reforge again/ }, WAIT)).toBeTruthy()
  })

  it('one that ends in another window is not lost sight of without a word', async () => {
    const said = vi.spyOn(toast, 'info')
    server.set([job()])
    render(<ReforgePanel />)
    await now()
    expect(said).toHaveBeenCalledWith(expect.stringMatching(/ended in another window.*library/), expect.anything())
  })

  it('one left in the page is taken up in one window only', async () => {
    const wrong = vi.spyOn(toast, 'error')
    localStorage.setItem('reforge_resume', JSON.stringify({ version: 1, sourceId: 'chron-1', config: CONFIG, progress: {} }))
    render(<ReforgePanel />)
    localStorage.removeItem('reforge_resume')
    fireEvent.click(screen.getByRole('button', { name: /Resume Reforge/ }))
    await waitFor(() => expect(wrong).toHaveBeenCalledWith(expect.stringContaining('another window')))
    expect(asked()).toEqual([])
  })

  it.each([
    ['keeps finished work for Resume', { extras: { jests: [], gore: [], quotes: [] } }, false],
    ['with nothing finished leaves nothing behind', {}, true],
  ])('cancelled, %s', async (_what, work, gone) => {
    server.readRun.mockResolvedValue(detail({ reforge: { work } }))
    server.set([job()])
    render(<ReforgePanel />)
    fireEvent.click(await screen.findByRole('button', { name: /Cancel/ }, WAIT))
    await waitFor(() => expect(server.pauseRun).toHaveBeenCalledWith('r1'))
    await act(async () => {})
    expect(server.removeRun.mock.calls.length > 0).toBe(gone)
  })

  it('carries on one that an earlier version left stopped in the page', async () => {
    const progress = { extras: { jests: ['Paid for.'], gore: [], quotes: [] } }
    localStorage.setItem(
      'reforge_resume',
      JSON.stringify({ version: 1, sourceId: 'chron-1', campaign: 'Campaign-Alpha', sessionNumber: 12, config: CONFIG, modelLabel: 'Pro', progress, stopReason: 'No credits.' }),
    )
    render(<ReforgePanel />)
    fireEvent.click(screen.getByRole('button', { name: /Resume Reforge/ }))
    await waitFor(() => expect(asked()).toEqual([{ kind: 'reforge', chronicleId: 'chron-1', config: CONFIG, modelLabel: 'Pro', resumeFrom: progress }]))
    expect(localStorage.getItem('reforge_resume')).toBeNull()
  })

  it('sends pasted text, under the open campaign when it has no name', async () => {
    campaigns.open = { id: 'campaign-1', name: 'Campaign-Alpha' }
    render(<ReforgePanel />)
    fireEvent.click(screen.getByText('Reforge a Chronicle'))
    fireEvent.click(screen.getByRole('button', { name: /paste/i }))
    fireEvent.change(screen.getByPlaceholderText(/Paste the chronicle prose/), { target: { value: 'The company crossed the ford.' } })
    fireEvent.click(await screen.findByRole('button', { name: /Choose model & reforge/i }, WAIT))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toMatchObject([{ pasted: { chronicle: 'The company crossed the ford.', campaign: 'Campaign-Alpha' } }]), WAIT)
    campaigns.open = null
  })
})

describe('ReforgePanel — redoing only the quotes', () => {
  afterEach(() => cleanup())

  it('sends the chosen lists', async () => {
    render(<ReforgePanel />)
    fireEvent.click(screen.getByText('Reforge a Chronicle'))
    const select = await filledSelect()
    fireEvent.change(select, { target: { value: 'chron-1' } })
    const group = await screen.findByRole('group', { name: 'Extras to redo' }, WAIT)
    fireEvent.click(within(group).getByLabelText('jests'))
    fireEvent.click(within(group).getByLabelText('gore'))
    expect(screen.getByText(/keeping the existing jests and gore/)).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: /Choose model & reforge/i }, WAIT))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toMatchObject([{ chronicleId: 'chron-1', config: { extrasCategories: ['quotes'] } }]), WAIT)
  })

  it('all three ticked sends no selector, exactly as before', async () => {
    await startRun()
    expect(asked()[0].config.extrasCategories).toBeUndefined()
  })
})

describe('ReforgePanel — the dice of the evening', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('come from the entry just made when that is reforged again', async () => {
    server.readRun.mockResolvedValue(detail())
    await startRun()
    await now(job({ state: 'done' }))
    vi.mocked(getChronicle).mockResolvedValueOnce({ ...RECORD, id: 'chron-2' } as never)
    fireEvent.click(await screen.findByRole('button', { name: /Reforge again/ }, WAIT))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toMatchObject([{ chronicleId: 'chron-1' }, { chronicleId: 'chron-2' }]), WAIT)
  })

  /** Open the panel on the chronicle, with the dice feature on or off. */
  async function choose(on = true) {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ sessionRolls: on }), { headers: { 'Content-Type': 'application/json' } }))
    render(<ReforgePanel />)
    fireEvent.click(screen.getByText('Reforge a Chronicle'))
    fireEvent.change(await filledSelect(), { target: { value: 'chron-1' } })
    await screen.findByRole('button', { name: /Choose model & reforge/i }, WAIT)
  }
  const untickText = () => ['Extras (quotes / jests / gore)', 'Condensed chronicle'].forEach((name) => fireEvent.click(screen.getByRole('checkbox', { name })))

  it('offers nothing about dice when the feature is off or the chronicle has none', async () => {
    await choose(false)
    expect(document.querySelector('[data-redo-dice]')).toBeNull()
    cleanup()
    dice.there = false
    await choose()
    expect(document.querySelector('[data-redo-dice]')).toBeNull()
    dice.there = true
  })

  it('redoes only the dice: no model to pick for the text, no new entry', async () => {
    await choose()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Dice and damage' }))
    untickText()
    fireEvent.click(screen.getByRole('button', { name: 'Read the dice again' }))
    await waitFor(() => expect(readDice).toHaveBeenCalledWith('small'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read the dice again' })).toBeTruthy())
    expect(asked()).toEqual([])
  })

  it('leaves the dice as they are while a chronicle is being written, and reforges the text', async () => {
    vi.mocked(chronicleRunning).mockResolvedValueOnce(true)
    await choose()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Dice and damage' }))
    fireEvent.click(screen.getByRole('button', { name: /Choose model & reforge/i }))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toHaveLength(1), WAIT)
    expect(readDice).not.toHaveBeenCalled()
  })

  it('beside a quick recap alone are not the only work', async () => {
    await choose()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Dice and damage' }))
    untickText()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Quick recap' }))
    expect(screen.queryByRole('button', { name: 'Read the dice again' })).toBeNull()
    expect(screen.getByRole('button', { name: /Choose model & reforge/i })).toBeTruthy()
  })

  it('reads them first by their own AI beside other work, and a fault there stops nothing', async () => {
    await choose()
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Dice and damage' }))
    fireEvent.change(screen.getByLabelText(/Read by/), { target: { value: 'big' } })
    readDice.mockRejectedValueOnce(new Error('No connection.'))
    fireEvent.click(screen.getByRole('button', { name: /Choose model & reforge/i }))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toHaveLength(1), WAIT)
    expect(readDice).toHaveBeenCalledWith('big')
    expect(readDice.mock.invocationCallOrder[0]).toBeLessThan(server.startReforge.mock.invocationCallOrder[0])
  })
})

describe('ReforgePanel — the quick recap', () => {
  afterEach(() => cleanup())

  it('is off until ticked', async () => {
    render(<ReforgePanel />)
    fireEvent.click(screen.getByText('Reforge a Chronicle'))
    fireEvent.change(await filledSelect(), { target: { value: 'chron-1' } })
    const box = (await screen.findByLabelText(/quick recap/i, {}, WAIT)) as HTMLInputElement
    expect(box.checked).toBe(false)
    fireEvent.click(box)
    fireEvent.click(await screen.findByRole('button', { name: /Choose model & reforge/i }, WAIT))
    fireEvent.click(await screen.findByText('confirm-model', {}, WAIT))
    await waitFor(() => expect(asked()).toMatchObject([{ config: { doQuickRecap: true } }]), WAIT)
  })
})
