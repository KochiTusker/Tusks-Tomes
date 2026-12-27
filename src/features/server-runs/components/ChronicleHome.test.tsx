// @vitest-environment jsdom
// The runs on screen, over a stand-in for the server's list. A whole run in a
// real browser is in docker/qa/ui/runs/.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobDetail, JobSummary } from '@shared/contracts/jobs'
import { initialRefinementState } from '@shared/engine/pipeline/types'
import type { ServerSide } from '@/features/pipeline'
import { useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { ChronicleHome } from './ChronicleHome'
import { RunNotice } from './RunNotice'

const job = (over: Partial<JobSummary> = {}): JobSummary => ({
  id: 'job-a',
  kind: 'chronicle', chronicleId: null,
  state: 'running',
  phase: 'phase1_ground',
  done: 2,
  total: 8,
  startedAt: new Date().toISOString(),
  updatedAt: '2030-01-01T00:00:00Z',
  campaign: 'Campaign-Alpha',
  sessionNumber: 4,
  reason: null,
  resetsAt: null,
  questions: 0,
  held: false,
  spentUsd: 0.12,
  limitUsd: 1,
  toCheck: false,
  ...over,
})

let on: boolean
let jobs: JobSummary[]
let detail: Partial<JobDetail>
let asked: { method: string; path: string; body: unknown }[]
/** What the server says to anything but a read. */
let refusal: string | null
let status: number
let saved: { campaign: string; sessionNumber: number }[]
let server: ServerSide

beforeEach(() => {
  on = true
  jobs = []
  detail = { run: initialRefinementState, spend: null }
  asked = []
  refusal = null
  status = 200
  saved = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = String(url)
    if (path === '/api/settings') return Response.json({ serverRuns: on, runSpendCapUsd: 0 })
    if (method !== 'GET') {
      asked.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return refusal ? Response.json({ error: refusal }, { status: 409 }) : Response.json({})
    }
    if (path === '/api/chronicle-library') return Response.json({ chronicles: saved })
    if (path === '/api/jobs') return Response.json({ jobs }, { status })
    return Response.json({ ...jobs.find((j) => path.endsWith(j.id)), ...detail })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const show = () =>
  render(
    <ChronicleHome
      page={(s) => {
        server = s
        return <p>The form</p>
      }}
    />,
  )
const card = () => screen.findByTestId('running-now')
/** A run in the list, by how it stands. */
const row = (stands: string | RegExp) => within(screen.getByTestId('running-now')).getByRole('button', { name: stands })

it('gives an empty form beside the run when one was asked for', async () => {
  jobs = [job()]
  const page = (s: ServerSide) => <p>{s.stepAside ? 'aside' : 'The form'}</p>
  const { rerender } = render(<ChronicleHome page={page} />)
  await screen.findByText('aside')
  rerender(<ChronicleHome page={page} show={{ id: null }} />)
  await screen.findByText('The form')
  rerender(<ChronicleHome page={page} show={{ id: 'job-a' }} />)
  await screen.findByText('aside')
})

it('offers the next number for a session started beside one under way', async () => {
  localStorage.setItem('campaign', JSON.stringify('Campaign-Alpha'))
  localStorage.setItem('sessionNumber', '4')
  jobs = [job()]
  const page = (s: ServerSide) => <p>{s.stepAside ? 'aside' : 'The form'}</p>
  const { rerender } = render(<ChronicleHome page={page} />)
  await screen.findByText('aside')
  rerender(<ChronicleHome page={page} show={{ id: null }} />)
  await screen.findByText('The form')
  expect(localStorage.getItem('sessionNumber')).toBe('5')
  // Another campaign's number is its own.
  localStorage.setItem('campaign', JSON.stringify('Campaign-Beta'))
  localStorage.setItem('sessionNumber', '4')
  cleanup()
  render(<ChronicleHome page={page} show={{ id: null }} />)
  await screen.findByText('The form')
  expect(localStorage.getItem('sessionNumber')).toBe('4')
})

it('offers a number after those already written, beside another campaign waiting for answers', async () => {
  localStorage.setItem('campaign', JSON.stringify('Campaign-Alpha'))
  localStorage.setItem('sessionNumber', '1')
  jobs = [job({ campaign: 'Campaign-Beta', state: 'waiting-for-answers', questions: 1 })]
  saved = [{ campaign: 'Campaign-Alpha', sessionNumber: 1 }, { campaign: 'Campaign-Alpha', sessionNumber: 11 }, { campaign: 'Campaign-Beta', sessionNumber: 30 }]
  render(<ChronicleHome show={{ id: null }} page={() => <p>The form</p>} />)
  await waitFor(() => expect(localStorage.getItem('sessionNumber')).toBe('12'))
})

it('leaves the number of a recording under way, and one typed while the library is read', async () => {
  const number = () => localStorage.getItem('sessionNumber')
  localStorage.setItem('campaign', JSON.stringify('Campaign-Alpha'))
  localStorage.setItem('sessionNumber', '3')
  saved = [{ campaign: 'Campaign-Alpha', sessionNumber: 3 }, { campaign: 'Campaign-Alpha', sessionNumber: 11 }]
  const Typed = () => {
    const [, set] = useLocalStorage<number>('sessionNumber', 1)
    return <button onClick={() => set(3)}>type 3</button>
  }
  const page = () => <Typed />
  render(<ChronicleHome page={page} show={{ id: null, goingOn: true }} />)
  await act(async () => {})
  expect(number()).toBe('3')
  localStorage.setItem('sessionNumber', '11')
  cleanup()
  let answer = () => {}
  const held = new Promise<void>((resolve) => (answer = resolve))
  const before = fetch
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (String(url) === '/api/chronicle-library') await held
    return before(url, init)
  })
  render(<ChronicleHome page={page} show={{ id: null }} />)
  fireEvent.click(await screen.findByText('type 3'))
  await act(async () => answer())
  expect(number()).toBe('3')
  // Asked for again, it moves on, though the form was open all along.
  cleanup()
  const again = render(<ChronicleHome page={page} show={{ id: null }} />)
  await waitFor(() => expect(number()).toBe('12'))
  saved.push({ campaign: 'Campaign-Alpha', sessionNumber: 12 })
  again.rerender(<ChronicleHome page={page} show={{ id: null }} />)
  await waitFor(() => expect(number()).toBe('13'))
})

it('puts the form before the questions of the session before, which stay one press away', async () => {
  jobs = [job({ state: 'waiting-for-answers', questions: 2 })]
  detail = { run: { ...initialRefinementState, status: 'awaiting_dm' } }
  render(<ChronicleHome show={{ id: null }} page={() => <p>The form</p>} />)
  const runs = await card()
  expect(within(runs).queryByRole('button', { name: 'Stop' })).toBeNull()
  expect(screen.getByText('The form').compareDocumentPosition(runs)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  fireEvent.click(row(/2 questions for the DM/))
  expect(await screen.findByRole('button', { name: 'Stop' })).toBeTruthy()
})

it('opens a finished run by itself though an older one was stopped, and leaves transcriptions out', async () => {
  jobs = [job({ id: 'job-new', state: 'done' }), job({ id: 'job-old', sessionNumber: 3, state: 'stopped' }), { id: 't', kind: 'transcribe', state: 'running' } as never]
  show()
  await waitFor(() => expect(server?.finished?.id).toBe('job-new'))
  expect(within(await card()).queryAllByRole('button', { name: /session/ })).toHaveLength(1)
})

const again = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')))

describe('beside an older session that still waits for answers', () => {
  const waits = job({ id: 'job-old', sessionNumber: 3, state: 'waiting-for-answers', questions: 1 })
  const inFull = () => within(screen.getByTestId('running-now')).queryByRole('status')?.textContent

  it('shows the run just begun', async () => {
    jobs = [waits]
    show()
    await waitFor(() => expect(inFull()).toBe('1 question for the DM'))
    const before = fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return before(url, init)
      jobs = [job({ sessionNumber: 14 }), waits]
      return Response.json(jobs[0])
    })
    await act(() => server.start!({} as never))
    expect(inFull()).toBe('Grounding names in your lore, part 3 of 8')
  })

  it('keeps the run being watched on the page when it finishes, with the other as a line under it', async () => {
    jobs = [job({ sessionNumber: 14 }), waits]
    render(<ChronicleHome show={{ id: 'job-a' }} page={(s) => ((server = s), (<p>The form</p>))} />)
    await waitFor(() => expect(inFull()).toContain('part 3 of 8'))
    jobs = [job({ sessionNumber: 14, state: 'done' }), waits]
    await again()
    expect(server.finished).toEqual({ id: 'job-a', askedFor: false, watched: true })
    act(() => server.onShowing('job-a', true))
    expect(inFull()).toBeUndefined()
    expect(screen.getByText('The form').compareDocumentPosition(screen.getByTestId('running-now'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(row(/1 question for the DM/))
    expect(inFull()).toBe('1 question for the DM')
  })

  it('opens a finished one pressed on another page', async () => {
    jobs = [job({ sessionNumber: 14, state: 'done' }), waits]
    const page = (s: ServerSide) => ((server = s), (<p>The form</p>))
    const { rerender } = render(<ChronicleHome page={page} />)
    await screen.findByText(/session 14/)
    rerender(<ChronicleHome page={page} show={{ id: 'job-a' }} />)
    expect(server.finished).toEqual({ id: 'job-a', askedFor: true })
    expect(inFull()).toBeUndefined()
  })
})

it('shows in full the run pressed on another page, each time it is pressed', async () => {
  jobs = [job(), job({ id: 'job-b', sessionNumber: 9, state: 'paused', reason: 'quota' })]
  const page = () => <p>The form</p>
  const { rerender } = render(<ChronicleHome page={page} />)
  await screen.findByRole('button', { name: 'Pause' })
  rerender(<ChronicleHome page={page} show={{ id: 'job-b' }} />)
  await waitFor(() => expect(within(screen.getByTestId('running-now')).getByRole('button', { name: 'Resume' })).toBeTruthy())
  fireEvent.click(row(/part 3 of 8/))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy())
  rerender(<ChronicleHome page={page} show={{ id: 'job-b' }} />)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy())
})
const press = (name: string, within_ = screen.getByTestId('running-now')) =>
  fireEvent.click(within(within_).getByRole('button', { name }))

describe('the runs on the Chronicle page', () => {
  it('is the page alone with server runs off and no run left', async () => {
    on = false
    show()
    await waitFor(() => expect(server.limitInSettings).toBe(0))
    await act(async () => {})
    expect(screen.queryByTestId('running-now')).toBeNull()
    expect(server.start).toBeUndefined()
    expect(server.stepAside).toBe(false)
  })

  it('still shows a run that was started before the switch was turned off', async () => {
    on = false
    jobs = [job()]
    show()
    expect((await card()).textContent).toContain('Grounding names in your lore, part 3 of 8')
    expect(server.start).toBeUndefined()
    expect(server.stepAside, 'the next one runs in the page, so its form stays').toBe(false)
  })

  it('says how far a run is and that the page can be closed, and pauses it', async () => {
    jobs = [job()]
    show()
    const el = await card()
    expect(el.textContent).toContain('Campaign-Alpha, session 4')
    expect(el.textContent).toContain('You can close this page')
    expect(el.textContent).toContain('$0.12 spent, pauses at $1.00')
    expect(server.stepAside).toBe(true)
    press('Pause')
    await waitFor(() => expect(asked).toEqual([{ method: 'POST', path: '/api/jobs/job-a/pause', body: {} }]))
  })

  it('keeps counting the time while one long answer is awaited', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      jobs = [job()]
      show()
      expect(await card()).toHaveTextContent('just now')
      await act(() => vi.advanceTimersByTimeAsync(7 * 60_000))
      expect(await card()).toHaveTextContent('7 min ago')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says beside it which steps are done and to come, and what it has used', async () => {
    jobs = [job({ phase: 'phase4_extras' })]
    detail = {
      run: { ...initialRefinementState, outputSelection: { chronicle: true, extras: true, condensed: false, condensePercentage: 20, quickRecap: true } },
      spend: {
        id: 'r',
        startedAt: '2030-01-01T00:00:00Z',
        estimateUsd: 2,
        lines: [
          { provider: 'openrouter', model: 'some/model', basis: 'billed', calls: 7, inputTokens: 120_000, cachedInputTokens: 0, outputTokens: 9_000, thinkingTokens: 0, dollars: 0.42 },
        ],
      },
    }
    show()
    const used = await screen.findByTestId('run-spend')
    expect(used.textContent).toContain('What it has used so far')
    expect(used.textContent).toContain('Cost$0.42')
    expect(used.textContent).toContain('The estimate was $2.00')
    expect(screen.getByRole('list', { name: 'Steps' }).textContent).toBe(
      'Grounding names in your lore, doneChecking for questions, doneYour answers, doneWriting the chronicle, done' +
        'Collecting quotes and momentsCondensing the chronicle, to come',
    )
  })

  it('goes on without a word when what a working run has used cannot be read', async () => {
    jobs = [job()]
    const before = fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      String(url).endsWith('job-a') ? Response.json({ error: 'Busy.' }, { status: 500 }) : before(url, init),
    )
    show()
    await card()
    await act(async () => {})
    expect(screen.queryByText(/could not be read/)).toBeNull()
    expect(screen.queryByTestId('run-spend')).toBeNull()
  })

  it('stops only after asking', async () => {
    jobs = [job()]
    show()
    await card()
    press('Stop')
    expect(asked).toEqual([])
    press('Stop', await screen.findByRole('dialog'))
    await waitFor(() => expect(asked.map((a) => a.path)).toEqual(['/api/jobs/job-a/stop']))
  })

  it('resumes one that Tomes closed on, with the choices only the browser holds', async () => {
    localStorage.setItem('claude_failsafe_enabled', 'true')
    jobs = [job({ state: 'interrupted' })]
    show()
    expect((await card()).textContent).toContain('Resume carries on from part 3 of 8')
    press('Resume')
    await waitFor(() =>
      expect(asked).toMatchObject([
        { path: '/api/jobs/job-a/resume', body: { browser: { claude_failsafe_enabled: 'true' } } },
      ]),
    )
  })

  it('says what was refused, in the words of the server', async () => {
    refusal = 'Add your OpenRouter API key in Settings, then try again.'
    jobs = [job({ state: 'paused', reason: 'user' })]
    show()
    await card()
    press('Resume')
    expect((await screen.findByRole('alert')).textContent).toBe(refusal)
  })

  it('gives the reason a run paused, and says so on the other pages', async () => {
    jobs = [job({ state: 'paused', reason: 'error' })]
    detail.message = 'The key was refused.'
    show()
    expect(await screen.findByText('The key was refused.')).toBeTruthy()
    cleanup()
    const opened = vi.fn()
    render(<RunNotice onOpen={opened} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show' }))
    expect(opened).toHaveBeenCalled()
  })

  it('says on the other pages that a run in the page itself has questions', async () => {
    localStorage.setItem(
      'refinement_state',
      JSON.stringify({ ...initialRefinementState, status: 'awaiting_dm', rawTranscript: 'x', campaign: 'Campaign-Alpha', sessionNumber: 7, ownIdentity: true }),
    )
    const opened = vi.fn()
    render(<RunNotice onOpen={opened} />)
    expect((await screen.findByRole('status')).textContent).toContain('Your chronicle is waiting for you. Campaign-Alpha, session 7')
    fireEvent.click(screen.getByRole('button', { name: 'Answer' }))
    expect(opened).toHaveBeenCalledWith()
  })

  it('says on the other pages that a finished one has something to check, until somebody has looked', async () => {
    jobs = [job({ state: 'done', toCheck: true }), job({ id: 'job-b' })]
    const opened = vi.fn()
    render(<RunNotice onOpen={opened} />)
    expect((await screen.findByRole('status')).textContent).toContain('Finished, with something to check')
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    const id = opened.mock.calls[0][0] as string
    cleanup()
    render(<ChronicleHome show={{ id }} page={(s) => ((server = s), (<p>The form</p>))} />)
    expect(server.finished).toEqual({ id, askedFor: true })
    act(() => server.onShowing?.(id, true))
    cleanup()
    const { container } = render(<RunNotice onOpen={opened} />)
    await act(async () => {})
    expect(container.textContent).toBe('')
  })

  it('still says so when the page took it up behind another one', async () => {
    jobs = [job({ state: 'done', toCheck: true })]
    render(<ChronicleHome inView={false} page={(s) => ((server = s), (<p>The form</p>))} />)
    await waitFor(() => expect(server.finished).toBeTruthy())
    act(() => server.onShowing?.(jobs[0].id, true))
    cleanup()
    render(<RunNotice onOpen={() => {}} />)
    expect((await screen.findByRole('status')).textContent).toContain('something to check')
  })

  it('does not nag about a pause somebody asked for', async () => {
    jobs = [job({ state: 'paused', reason: 'user' })]
    show()
    await card()
    cleanup()
    const { container } = render(<RunNotice onOpen={() => {}} />)
    await act(async () => {})
    expect(container.textContent).toBe('')
  })

  it('keeps a run of its own in full and the rest in a list, one press away', async () => {
    jobs = [job({ id: 'job-b', state: 'queued', sessionNumber: 5 }), job()]
    show()
    const el = await card()
    expect(within(el).getByRole('status').textContent).toContain('part 3 of 8')
    fireEvent.click(row(/session 5/))
    expect(within(el).getByRole('status').textContent).toBe('Starts when the run before it finishes')
  })

  it('brings the form back for a new session', async () => {
    jobs = [job()]
    show()
    await card()
    press('Add another session')
    expect(server.stepAside).toBe(false)
  })

  it('leaves a watched run alone when another tab opened it here already, and forgets one when the next session is added', async () => {
    jobs = [job()]
    show()
    await card()
    act(() => server.onShowing('job-a', true))
    jobs = [job({ state: 'done' }), job({ id: 'job-b', state: 'done' })]
    await again()
    // As it is already here, not as one to put here.
    expect(server.finished).toEqual({ id: 'job-a', askedFor: false })
    fireEvent.click(row(/Finished/))
    expect(server.finished).toEqual({ id: 'job-b', askedFor: true })
    act(() => server.onStartOver(undefined))
    expect(server.finished).toBeUndefined()
  })

  it('keeps a chronicle the page holds in front of a run that waits, until that run is asked for', async () => {
    jobs = [job({ id: 'job-old', sessionNumber: 3, state: 'waiting-for-answers', questions: 1 })]
    const page = (s: ServerSide) => ((server = s), (<p>The page</p>))
    const { rerender } = render(<ChronicleHome page={page} />)
    const asked = () => within(screen.getByTestId('running-now')).queryByRole('status')?.textContent
    await waitFor(() => expect(asked()).toBe('1 question for the DM'))
    // As after a reload: the chronicle is there, and nothing was pressed.
    act(() => server.onShowing(undefined, true, 'Campaign-Alpha, session 24'))
    expect(asked()).toBeUndefined()
    // Answer: the question alone, and the chronicle one press away.
    rerender(<ChronicleHome page={page} show={{ id: 'job-old' }} />)
    expect(asked()).toBe('1 question for the DM')
    expect(screen.getByText('The page').closest('.hidden')).toBeTruthy()
    fireEvent.click(row(/session 24/))
    expect(asked()).toBeUndefined()
    expect(screen.getByText('The page').closest('.hidden')).toBeNull()
    // Read it, from Home.
    rerender(<ChronicleHome page={page} show={{ id: 'job-old' }} />)
    rerender(<ChronicleHome page={page} show={{ id: null, goingOn: true }} />)
    expect(asked()).toBeUndefined()
  })

  it('hands the page the last finished run, and asks for no other', async () => {
    jobs = [job({ id: 'job-b', state: 'done' }), job({ state: 'done' })]
    show()
    await waitFor(() => expect(server.finished).toEqual({ id: 'job-b', askedFor: false }))
    act(() => server.onShowing('job-b', true))
    expect((await card()).textContent).toContain('Earlier chronicles')
    // The chronicle on the page comes first.
    expect(screen.getByText('The form').compareDocumentPosition(screen.getByTestId('running-now'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    fireEvent.click(row(/Finished/))
    expect(server.finished).toEqual({ id: 'job-a', askedFor: true })
  })

  it('says when Tomes stops answering, but not over one lost answer, and catches up', async () => {
    jobs = [job()]
    show()
    await card()
    status = 500
    await again()
    expect(screen.queryByRole('alert')).toBeNull()
    await again()
    expect((await screen.findByRole('alert')).textContent).toContain("Can't reach Tusk's Tomes")
    expect(screen.getByTestId('running-now').textContent).toContain('part 3 of 8')
    status = 200
    await again()
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('opens a finished run by itself once, in any tab, and never into a page that had work of its own', async () => {
    jobs = [job({ state: 'done' })]
    show()
    await waitFor(() => expect(server.finished?.id).toBe('job-a'))
    act(() => server.onPassedOver())
    expect(server.finished).toBeUndefined()
    cleanup()
    show()
    await card()
    expect(server.finished).toBeUndefined()
    fireEvent.click(row(/Finished/))
    expect(server.finished).toEqual({ id: 'job-a', askedFor: true })
  })

  describe('with questions for the DM', () => {
    const question = (text: string) => ({ id: 'q1', question: text })
    const asking = (over: Partial<JobSummary> = {}) => job({ state: 'waiting-for-answers', questions: 1, ...over })
    beforeEach(() => {
      detail = {
        run: { ...initialRefinementState, dmQuestions: [question('Who opened the gate?')] as JobDetail['run']['dmQuestions'] },
      }
    })

    it('keeps a half-typed answer when another run comes to need answers too, or takes its place', async () => {
      jobs = [asking()]
      show()
      fireEvent.change(await screen.findByLabelText(/Who opened the gate/), { target: { value: 'PC-Alpha did' } })
      jobs = [asking({ id: 'job-b', sessionNumber: 5 }), asking({ updatedAt: '2030-01-01T00:01:00Z' })]
      await again()
      const box = () => screen.getByLabelText<HTMLTextAreaElement>(/Who opened the gate/)
      expect(within(screen.getByTestId('running-now')).getByText('Campaign-Alpha, session 4', { selector: 'p' })).toBeTruthy()
      expect(box().value).toBe('PC-Alpha did')
      fireEvent.click(row(/session 5/))
      await waitFor(() => expect(box().value).toBe(''))
      fireEvent.click(row(/session 4/))
      await waitFor(() => expect(box().value).toBe('PC-Alpha did'))
    })

    it('sends the outputs only when changed, then the answers, and keeps both when refused', async () => {
      refusal = 'The disk is full.'
      jobs = [asking({ id: 'job-c' })]
      show()
      fireEvent.change(await screen.findByLabelText(/Who opened the gate/), { target: { value: 'PC-Beta did' } })
      press('Continue to chronicle')
      expect((await screen.findByRole('alert')).textContent).toBe(refusal)
      expect(asked).toEqual([
        { method: 'POST', path: '/api/jobs/job-c/answers', body: { answers: { q1: 'PC-Beta did' }, funnyMoments: '' } },
      ])
      refusal = null
      asked = []
      fireEvent.click(screen.getByRole('checkbox', { name: /extras/i }))
      press('Continue to chronicle')
      await waitFor(() => expect(asked.map((a) => a.path)).toEqual(['/api/jobs/job-c/outputs', '/api/jobs/job-c/answers']))
      expect(asked[0].body).toMatchObject({ extras: false })
      expect(asked[1].body).toMatchObject({ answers: { q1: 'PC-Beta did' } })
    })

    it('has what was typed after a reload, until it is sent', async () => {
      localStorage.setItem('server_run_drafts', JSON.stringify({ 'job-d': { answers: { q1: 'PC-Gamma did' }, funny: 'The mule' }, gone: { answers: {} } }))
      jobs = [asking({ id: 'job-d' })]
      show()
      const box = await screen.findByLabelText<HTMLTextAreaElement>(/Who opened the gate/)
      expect(box.value).toBe('PC-Gamma did')
      fireEvent.change(box, { target: { value: 'PC-Gamma and the mule' } })
      expect(JSON.parse(localStorage.getItem('server_run_drafts')!)).toEqual({ 'job-d': { answers: { q1: 'PC-Gamma and the mule' }, funny: 'The mule' } })
      press('Continue to chronicle')
      await waitFor(() => expect(asked.at(-1)?.body).toEqual({ answers: { q1: 'PC-Gamma and the mule' }, funnyMoments: 'The mule' }))
      await waitFor(() => expect(localStorage.getItem('server_run_drafts')).toBe('{}'))
    })

    it('says which outputs it will write as they are ticked, the quick recap with them', async () => {
      jobs = [asking({ id: 'job-d' })]
      show()
      const line = (await screen.findByText('What it will write')).parentElement!
      expect(line.textContent).not.toContain('quick recap')
      fireEvent.click(screen.getByRole('checkbox', { name: /quick recap/i }))
      expect(line.textContent).toContain('quick recap')
      const condensed = screen.getByRole<HTMLInputElement>('checkbox', { name: /condensed/i })
      if (!condensed.checked) fireEvent.click(condensed)
      expect(line.textContent).toContain('condensed chronicle')
      fireEvent.change(screen.getByRole('slider'), { target: { value: '0' } })
      expect(line.textContent).not.toContain('condensed chronicle')
      press('Continue to chronicle')
      await waitFor(() => expect(asked).toHaveLength(2))
      expect(asked[0].body).toMatchObject({ chronicle: true, quickRecap: true })
    })
  })

  // Last: a page on another device stays one.
  it('leaves another device to run its own chronicles', async () => {
    status = 403
    show()
    await act(async () => {})
    expect(server.start).toBeUndefined()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
