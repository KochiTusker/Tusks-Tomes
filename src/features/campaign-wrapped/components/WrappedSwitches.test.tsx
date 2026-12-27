// @vitest-environment jsdom
//
// Switching Campaign Wrapped on and off: the one offer beside a chronicle, the
// question about the extra AI, and what is said before anything stops.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), message: vi.fn() } }))
const cost = vi.hoisted(() => ({ ready: true, said: 'It costs about $0.04.', price: { paidBy: ['openrouter'], usd: 0.04 } }))
const asked = vi.hoisted((): unknown[][] => [])
vi.mock('../lib/readingCost', () => ({
  readingCost: async (letters: number, work: string) => {
    asked.push([letters, work])
    return { ...cost }
  },
}))
import { toast } from 'sonner'
import { PROVIDERS_CHANGED_EVENT } from '@/features/providers'
import { SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { ReadEachSession } from './ReadEachSession'
import { ReadingUsed } from './ReadingUsed'
import { WrappedAddOn } from './WrappedAddOn'
import { WrappedOffer } from './WrappedOffer'

let settings: Record<string, unknown>
/** Voices with no hero yet, or null where the heroes are known. */
let heard: string[] | null
let session: object
const campaign = 'Harbour Run'
/** What was sent to be read. */
let sent: object[]
/** Why a press starts no reading. */
let refusal: string | null
/** Settings can't be changed from this device. */
let elsewhere: boolean
/** The offer comes on screen. */
let onScreen: () => void
const NOT_READ = { campaign, state: 'unread', why: null, message: null, letters: 400_000, again: false }
const PLAN = { said: 'It uses your Claude plan.', price: { paidBy: [] as string[], usd: 0 } }
const PAID = { said: 'It costs about $0.04.', price: { paidBy: ['openrouter'], usd: 0.04 } }
let heroes: Record<string, string>
beforeEach(() => {
  settings = { campaignWrapped: false, wrappedReads: null, wrappedOffer: null, serverRuns: true }
  Object.assign(cost, { ready: true, ...PAID })
  elsewhere = false
  heard = null
  sent = []
  refusal = null
  session = NOT_READ
  let shown = () => {}
  onScreen = () => act(() => shown())
  vi.stubGlobal('IntersectionObserver', class {
    constructor(tell: (all: { isIntersecting: boolean }[]) => void) {
      tell([{ isIntersecting: false }])
      shown = () => tell([{ isIntersecting: true }])
    }
    observe() {}
    disconnect() {
      shown = () => {}
    }
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/campaign-wrapped/reading/session/')) return Response.json(session === NOT_READ && heard ? { ...session, why: 'no-heroes' } : session)
    if (url === '/api/campaign-wrapped/reading' && init?.method === 'POST') {
      if (refusal) return Response.json({ error: refusal }, { status: 409 })
      sent.push(JSON.parse(String(init.body)))
      session = { state: 'reading' }
      return Response.json({ reading: null }, { status: 202 })
    }
    if (url.startsWith('/api/campaign-wrapped')) {
      if (init?.method === 'PUT') {
        heroes = JSON.parse(String(init.body)).heroes
        heard = null
      }
      return Response.json({ campaigns: [], tally: { campaign, reading: { noHeroes: heard !== null, heard: heard ?? [] } } })
    }
    if (init?.method === 'POST' && elsewhere) return Response.json({ error: 'Only on the computer Tomes runs on.' }, { status: 403 })
    if (init?.method === 'POST') settings = { ...settings, ...JSON.parse(String(init.body)) }
    return Response.json(settings)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const enabled = (name: string) => waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false))
const saved = (what: object) => waitFor(() => expect(settings).toMatchObject(what))
const read = () => screen.getByRole<HTMLInputElement>('switch', { name: 'Read each new session automatically' })

it('is offered beside one chronicle, and starts with one press', async () => {
  const onOpen = vi.fn()
  render(<WrappedOffer chronicleId="c1" onOpen={onOpen} />)
  await screen.findByText(/about \$0\.04/)
  // Its page may be hidden behind another.
  expect(settings.wrappedOffer).toBeNull()
  onScreen()
  await saved({ wrappedOffer: 'c1', campaignWrapped: false })
  await enabled('Start tracking')
  press('Start tracking')
  await saved({ campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.04, wrappedOffer: 'answered' })
  await screen.findByText(/next sessions are read automatically/)
  press('Open Wrapped')
  expect(onOpen).toHaveBeenCalledOnce()
})

it('starts with the free counts alone when that is what was pressed', async () => {
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await screen.findByText(/about \$0\.04/)
  press('Only the free counts')
  await saved({ campaignWrapped: true, wrappedReads: false })
})

it('does not come back after No thanks, nor beside a later chronicle', async () => {
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await screen.findByRole('button', { name: 'No thanks' })
  // The offer may start to watch for this a moment after it is drawn.
  await waitFor(() => {
    onScreen()
    expect(settings).toMatchObject({ wrappedOffer: 'c1' })
  })
  cleanup()
  const { container } = render(<WrappedOffer chronicleId="c2" onOpen={() => {}} />)
  await new Promise((r) => setTimeout(r, 20))
  expect(container.innerHTML).toBe('')
  cleanup()
  // Still there with the first, until it is answered.
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: 'No thanks' }))
  await saved({ wrappedOffer: 'answered', campaignWrapped: false, wrappedReads: null })
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull())
})

it('asks about the extra AI, with its cost, and is a switch from then on', async () => {
  render(<ReadEachSession />)
  await screen.findByText(/about \$0\.04/)
  press('Not now')
  await saved({ wrappedReads: false })
  await waitFor(() => expect(read().checked).toBe(false))
  fireEvent.click(read())
  await saved({ wrappedReads: true })
})

it('cannot be said yes to without an AI', async () => {
  cost.ready = false
  render(<ReadEachSession />)
  await screen.findByRole('button', { name: 'Set one up' })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Yes, read each new session' }).disabled).toBe(true)
})

it('says what is no longer tracked, and stops only after that', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.04 })
  render(<WrappedAddOn />)
  await waitFor(() => expect(read().checked).toBe(true))
  await waitFor(() => expect(read().disabled).toBe(false))
  fireEvent.click(read())
  await screen.findByText(/no longer be tracked: crimes, romances/)
  press('Keep it on')
  expect(settings.wrappedReads).toBe(true)
  fireEvent.click(read())
  press('Stop reading them')
  await saved({ wrappedReads: false })

  fireEvent.click(screen.getByRole('switch', { name: 'Campaign Wrapped' }))
  await screen.findByText(/Nothing is deleted/)
  expect(settings.campaignWrapped).toBe(true)
  press('Switch it off')
  // Who switched it off is not offered it again.
  await saved({ campaignWrapped: false, wrappedOffer: 'answered' })
})

it.each([[PLAN, PAID], [PAID, PLAN]])('saves no yes to a cost that is no longer so, from any of the three (%j)', async (before, after) => {
  const views: [() => React.ReactElement, () => void][] = [
    [() => <WrappedOffer chronicleId="c1" onOpen={() => {}} />, () => press('Start tracking')],
    [() => <ReadEachSession />, () => press('Yes, read each new session')],
    [() => <ReadEachSession />, () => fireEvent.click(read())],
  ]
  for (const [i, [view, yes]] of views.entries()) {
    Object.assign(settings, { wrappedReads: i === 2 ? false : null })
    Object.assign(cost, before)
    render(view())
    await screen.findByText(new RegExp(before.said.replace('$', '\\$')))
    if (i < 2) await enabled(i ? 'Yes, read each new session' : 'Start tracking')
    else await waitFor(() => expect(read().disabled).toBe(false))
    Object.assign(cost, after)
    yes()
    await screen.findByText(new RegExp(after.said.replace('$', '\\$')))
    expect(settings.wrappedReads).toBe(i === 2 ? false : null)
    // Now that it has been seen, the same press is a yes.
    await waitFor(() => {
      if (settings.wrappedReads !== true) yes()
      expect(settings.wrappedReads).toBe(true)
    })
    expect({ paidBy: settings.wrappedReadsPaidBy, usd: settings.wrappedReadsUsd }).toEqual(after.price)
    cleanup()
    Object.assign(settings, { campaignWrapped: false, wrappedOffer: null })
  }
})

it('looks at the cost again when the AI is changed in Settings', async () => {
  Object.assign(cost, { ready: false, said: 'It needs an AI.' })
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await screen.findByRole('button', { name: 'Set one up' })
  expect(screen.queryByText(/It needs an AI/)).toBeNull()
  Object.assign(cost, { ready: true, ...PLAN })
  act(() => void window.dispatchEvent(new CustomEvent(PROVIDERS_CHANGED_EVENT)))
  await screen.findByText(/uses your Claude plan/)
  await enabled('Start tracking')
})

it('asks again when the AI would charge and the yes was for a plan, and never the other way round', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: [] })
  render(<ReadEachSession />)
  await screen.findByText(/Your AI now charges for this/)
  await enabled('Yes, read each new session')
  press('Yes, read each new session')
  await saved({ wrappedReads: true, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.04 })
  await waitFor(() => expect(read().checked).toBe(true))
  cleanup()
  Object.assign(cost, PLAN)
  render(<ReadEachSession />)
  await screen.findByText(/uses your Claude plan/)
  expect(read().checked).toBe(true)
})

it('asks for the yes again after the add-on was off', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true })
  render(<WrappedAddOn />)
  const add = await screen.findByRole<HTMLInputElement>('switch', { name: 'Campaign Wrapped' })
  await waitFor(() => expect(add.checked).toBe(true))
  fireEvent.click(add)
  press('Switch it off')
  // Whoever switched it off has answered the offer, too.
  await saved({ campaignWrapped: false, wrappedOffer: 'answered' })
})

it('opens a warning on the button that changes nothing, and goes back to the switch', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: false })
  render(<WrappedAddOn />)
  const add = await screen.findByRole<HTMLInputElement>('switch', { name: 'Campaign Wrapped' })
  await waitFor(() => expect(add.checked).toBe(true))
  add.focus()
  fireEvent.click(add)
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Keep it on'))
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  await waitFor(() => expect(document.activeElement).toBe(add))
  expect(settings.campaignWrapped).toBe(true)
})

it.each([[{ serverRuns: false }, 'Open Pipeline tuning'], [{}, 'Yes, these are my heroes']])('promises no reading while something is missing (%j)', async (more, way) => {
  Object.assign(settings, more)
  if (!('serverRuns' in more)) heard = ['PC-Alpha', 'PC-Beta']
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await enabled('Start tracking')
  press('Start tracking')
  await screen.findByRole('button', { name: way })
  expect(screen.queryByText(/next sessions are read automatically/)).toBeNull()
})

it('goes away where settings cannot be saved', async () => {
  elsewhere = true
  const { container } = render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await screen.findByRole('button', { name: 'No thanks' })
  onScreen()
  await waitFor(() => expect(container.innerHTML).toBe(''))
})

it('asks again when the AI got much dearer', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.04 })
  Object.assign(cost, { said: 'It costs about $0.35.', price: { paidBy: ['openrouter'], usd: 0.35 } })
  render(<ReadEachSession />)
  await screen.findByText(/Your AI now costs more for this/)
  await enabled('Yes, read each new session')
  press('Yes, read each new session')
  await saved({ wrappedReads: true, wrappedReadsUsd: 0.35 })
  await waitFor(() => expect(read().checked).toBe(true))
})

it.each([true, false])('names what is no longer tracked only where it was (%s)', async (reads) => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: reads, wrappedReadsPaidBy: ['openrouter'], wrappedReadsUsd: 0.04 })
  render(<WrappedAddOn />)
  const add = await screen.findByRole<HTMLInputElement>('switch', { name: 'Campaign Wrapped' })
  await waitFor(() => expect(add.checked).toBe(true))
  await waitFor(() => expect(read().checked).toBe(reads))
  fireEvent.click(add)
  await screen.findByText(/Its page goes away/)
  expect(!!screen.queryByText(/crimes, romances, promises, last words, heroes/)).toBe(reads)
})

const startTracking = async () => {
  render(<WrappedOffer chronicleId="c1" onOpen={() => {}} />)
  await enabled('Start tracking')
  press('Start tracking')
}

it('asks who the heroes are on the same card, and one press is the answer', async () => {
  heard = ['PC-Alpha (Player 1)', 'PC-Beta', 'PC-Gamma']
  await startTracking()
  await screen.findByText(/Tomes heard PC-Alpha, PC-Beta and PC-Gamma\. Are these your heroes\?/)
  fireEvent.click(screen.getByRole('checkbox', { name: 'PC-Gamma' }))
  press('Yes, these are my heroes')
  await screen.findByText(/next sessions are read automatically/)
  expect(heroes).toEqual({ 'PC-Alpha (Player 1)': 'PC-Alpha', 'PC-Beta': 'PC-Beta' })
  expect(screen.queryByRole('checkbox')).toBeNull()
})

it.each(['DM PC-Alpha', 'PC-Alpha - DM', 'PC-Alpha (Narrator)', 'Dungeon Master PC-Alpha'])('never takes the one who runs the game for a hero (%s)', async (voice) => {
  heard = [voice, 'PC-Beta', 'PC-Admiral']
  await startTracking()
  await screen.findByRole('button', { name: 'Yes, these are my heroes' })
  expect(screen.getAllByRole<HTMLInputElement>('checkbox').map((box) => box.checked)).toEqual([false, true, true])
  press('Yes, these are my heroes')
  await waitFor(() => expect(heroes).toEqual({ 'PC-Beta': 'PC-Beta', 'PC-Admiral': 'PC-Admiral' }))
})

it('asks once about a name that is spelt two ways, and about one that JavaScript knows too', async () => {
  heard = ['PC-Alpha', 'pc-alpha', 'constructor']
  await startTracking()
  await screen.findByRole('button', { name: 'Yes, these are my heroes' })
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  press('Yes, these are my heroes')
  await waitFor(() => expect(heroes).toEqual({ 'PC-Alpha': 'PC-Alpha', 'pc-alpha': 'PC-Alpha', constructor: 'constructor' }))
})

it('asks for the names where the transcript only numbers its voices', async () => {
  heard = ['SPEAKER_00', 'Speaker 2']
  await startTracking()
  const yes = await screen.findByRole<HTMLButtonElement>('button', { name: 'Yes, these are my heroes' })
  expect(yes.disabled).toBe(true)
  fireEvent.change(screen.getByRole('textbox', { name: 'The hero Speaker 2 plays' }), { target: { value: 'PC-Beta ' } })
  press('Yes, this is a hero')
  await waitFor(() => expect(heroes).toEqual({ 'Speaker 2': 'PC-Beta' }))
})

it('says what a transcript without names needs', async () => {
  heard = []
  await startTracking()
  await screen.findByText(/your transcripts don't say who is speaking/)
})

it.each([
  [{ state: 'waiting' }, /read for Wrapped next/],
  [{ state: 'reading' }, /Being read for Wrapped/],
  [{ state: 'read', found: [{ what: 'crime', count: 6 }, { what: 'promise', count: 1 }, { what: 'Borrowing', count: 2 }], whole: true }, /^Read for Wrapped: 6 crimes, 1 promise and Borrowing 2 times\.$/],
  [{ state: 'read', found: [], whole: false }, /nothing for the tally this time\. For a part of it, your AI declined or gave no answer/],
  [{ state: 'unread', why: 'left-out', message: null }, /as you asked\. The free counts still include it/],
  [{ state: 'unread', why: 'asks', message: null }, /costs more than you said yes to/],
  [{ state: 'unread', why: 'failed', message: '[Things that happened, part 1 of 1] No answer' }, /Couldn’t read this session for Wrapped: No answer\./],
])('says on the finished page where its session stands (%j)', async (now, said) => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedOffer: 'answered' })
  session = now.state === 'unread' ? { campaign, ...now } : now
  const onOpen = vi.fn()
  render(<WrappedOffer chronicleId="c2" onOpen={onOpen} />)
  expect((await screen.findByRole('status')).textContent).toMatch(said)
  press('Open Wrapped')
  // At its top, unless the page has a question to answer.
  expect(onOpen.mock.calls).toEqual([['why' in now && now.why === 'asks']])
})

it('offers to read the session it was said yes beside, for its own price and at a press of its own', async () => {
  await startTracking()
  await enabled('Read this one now')
  // The price of this one: it may be far longer than the session of three hours.
  expect(asked.at(-1)).toEqual([400_000, 'reading'])
  expect(sent).toEqual([])
  press('Read this one now')
  await screen.findByText(/Being read for Wrapped/)
  expect(sent).toMatchObject([{ campaign, sessions: ['c1'], again: false }])
  expect(screen.queryByRole('button', { name: 'Read this one now' })).toBeNull()
})

it('says so when it was read before and would be paid for again', async () => {
  session = { ...NOT_READ, again: true }
  await startTracking()
  await screen.findByText(/read for Wrapped before, but its words have changed/)
})

it.each([{ campaignWrapped: false }, { wrappedReads: false }])('no longer says it is on once it was switched off elsewhere (%j)', async (off) => {
  await startTracking()
  await enabled('Read this one now')
  Object.assign(settings, off)
  session = { ...NOT_READ, why: 'free' }
  act(() => void window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT)))
  await waitFor(() => expect(screen.queryByText('Campaign Wrapped is on')).toBeNull())
})

it('sends nothing when the price has changed since it was shown', async () => {
  await startTracking()
  await enabled('Read this one now')
  Object.assign(cost, { said: 'It costs about $0.90.', price: { paidBy: ['openrouter'], usd: 0.9 } })
  press('Read this one now')
  await screen.findByText(/about \$0\.90/)
  expect(sent).toEqual([])
})

it('keeps the button when the reading could not begin', async () => {
  await startTracking()
  await enabled('Read this one now')
  refusal = 'Tomes is already reading sessions.'
  press('Read this one now')
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining(refusal!)))
  await enabled('Read this one now')
})

it.each([
  [{ why: 'stopped' }, true],
  [{ why: 'failed', message: 'No answer' }, true],
  [{ why: 'free' }, false],
  [{ why: 'left-out' }, false],
  [{ why: 'asks' }, false],
  [{ why: 'no-heroes' }, false],
  [{ why: 'no-words' }, false],
  [{ why: 'declined' }, false],
])('offers it on a later look too, where nothing else comes first (%j)', async (now, offered) => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedOffer: 'answered' })
  session = { ...NOT_READ, ...now }
  render(<WrappedOffer chronicleId="c2" onOpen={() => {}} />)
  await screen.findByRole('status')
  expect(!!screen.queryByRole('button', { name: 'Read this one now' })).toBe(offered)
})

it('asks who the heroes are where that is why a session was not read', async () => {
  Object.assign(settings, { campaignWrapped: true, wrappedReads: true, wrappedOffer: 'answered' })
  heard = ['PC-Alpha']
  session = { campaign, state: 'unread', why: 'no-heroes', message: null }
  render(<WrappedOffer chronicleId="c2" onOpen={() => {}} />)
  await screen.findByText(/Tomes heard PC-Alpha\. Is this one of your heroes\?/)
  session = { state: 'reading' }
  press('Yes, this is a hero')
  await screen.findByText(/Being read for Wrapped/)
  expect(heroes).toEqual({ 'PC-Alpha': 'PC-Alpha' })
})

it.each([[0.042, '$0.04'], [0, 'nothing charged']])('says what the reading cost (%s)', async (usd, said) => {
  settings.campaignWrapped = true
  session = { state: 'read', found: [], whole: true, usd }
  render(<ReadingUsed chronicleId="c1" />)
  await screen.findByText(`Read for Wrapped afterwards: ${said}.`)
})

it('goes on looking after an answer that did not come, and not for a session that is gone', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  settings.campaignWrapped = true
  const answers = [Response.json({ state: 'reading' }), Response.json({ error: 'busy' }, { status: 500 }), Response.json({ state: 'read', found: [], whole: true, usd: 0 }), Response.json({ error: 'not found' }, { status: 404 }), Response.json({ error: 'only on this computer' }, { status: 403 })]
  const other = fetch
  let looks = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (url.includes('/reading/session/') ? answers[looks++] : other(url, init))))
  const { unmount } = render(<ReadingUsed chronicleId="c1" />)
  await vi.waitFor(() => expect(looks).toBe(1))
  await vi.advanceTimersByTimeAsync(5100)
  expect(looks).toBe(2)
  await vi.advanceTimersByTimeAsync(5100)
  await screen.findByText(/nothing charged/)
  unmount()
  render(<ReadingUsed chronicleId="gone" />)
  await vi.waitFor(() => expect(looks).toBe(4))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(looks).toBe(4)
  cleanup()
  render(<ReadingUsed chronicleId="from-a-phone" />)
  await vi.waitFor(() => expect(looks).toBe(5))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(looks).toBe(5)
  vi.useRealTimers()
})
