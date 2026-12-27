// @vitest-environment jsdom
//
// The list as the user meets it: nothing while it is off, a word added and
// counted, a moment taken off and put back, attendance corrected, a range.
// The server is an in-memory copy that counts with the real code.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { FIRST_LIST, type SessionFacts, type TallyList } from '@shared/contracts/campaignTally'
import { withListChange } from '@shared/wrapped/list'
import { MOMENT_KINDS, type FoundMoments, type ReadingState } from '@shared/contracts/foundMoments'
import { textId } from '@shared/wrapped/words'
import { playedSessions } from '@shared/wrapped/sessions'
import { campaignTally } from '@shared/wrapped/tally'

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
const cost = vi.hoisted(() => ({ ready: true, said: 'It uses your Claude plan.', price: { paidBy: [] as string[], usd: 0 } }))
const others = vi.hoisted((): object[] => [])
vi.mock('@/features/providers', async (real) => ({ ...(await real<object>()), fetchConfiguredCloudKeyOptions: async () => [...others] }))
vi.mock('@/features/routing', async (real) => ({ ...(await real<object>()), wrappedSession: async () => null, autoResolveSession: async () => ({ phases: { phase4: { cloudProvider: 'claudeCode', phaseTarget: { target: 'cloud' } } } }) }))
vi.mock('../lib/readingCost', () => ({ readingCost: async () => ({ ...cost }) }))
import { SWITCH_TAB_EVENT } from '@/platform/lib/appEvents'
import { CampaignWrapped } from './CampaignWrapped'
import { rangeOf } from './RangePicker'

const talk = (word: string) => Array.from({ length: 40 }, (_, i) => `${word}${i}`).join(' ')
const chronicles = [
  { id: 'c1', createdAt: '1', sessionNumber: 1, playedOn: '2027-01-08', playedMinutes: 200, extras: { quotes: [{ speaker: 'PC-Beta', line: 'Not the harp again.' }], jests: ['PC-Alpha argues with a door.'], exchanges: { 'PC-Alpha argues with a door.': [{ speaker: 'PC-Alpha', line: 'Open up.' }] } }, originalTranscript: `[PC-Alpha (Player 1)] ${talk('a')}\n[PC-Beta (Player 2)] Who has the lantern?\n[PC-Alpha (Player 1)] Lanterns are heavy.` },
  { id: 'c2', createdAt: '2', sessionNumber: 2, playedOn: '2027-01-22', groundedTranscript: `[PC-Alpha (Player 1)] ${talk('b')}\n[guest-voice] The lantern is out.` },
]

const SPEAKERS = ['PC-Alpha', 'PC-Beta'].map((characterName, i) => ({ discordUserId: String(i), characterName, playerName: `Player ${i + 1}` }))

let on: boolean
let list: TallyList
let leftOut: string
let removed: string[]
let there: SessionFacts['attendance']
let asked: string[]
let outOfReach: boolean
let speakers: typeof SPEAKERS
let found: Map<string, FoundMoments>
let reading: ReadingState | null
let sent: { sessions: string[]; again: boolean; other?: object } | null
beforeEach(() => {
  on = true
  list = { ...FIRST_LIST, counters: [] }
  leftOut = ''
  removed = []
  there = {}
  asked = []
  outOfReach = false
  speakers = SPEAKERS
  found = new Map()
  reading = null
  sent = null
  Object.assign(cost, { ready: true, said: 'It uses your Claude plan.', gone: undefined })
  others.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })
    asked.push(url)
    if (url === '/api/settings') return json({ campaignWrapped: on })
    if (url.startsWith('/api/campaign-wrapped/made?')) return json({ made: [] })
    if (url === '/api/campaign-wrapped/recordings') return json({ found: 1, missing: 1 })
    if (url === '/api/campaign-wrapped/reading') {
      if (init?.method === 'POST') sent = body
      if (init?.method === 'POST') reading = { campaign: body.campaign, state: 'reading', sessions: { done: 0, total: body.sessions.length }, parts: null, message: null, spentUsd: 0 }
      if (init?.method === 'DELETE') reading = { ...reading!, state: 'stopped' }
      return json({ reading })
    }
    if (url.startsWith('/api/campaign-wrapped/list?')) list = withListChange(list, body)
    if (url.startsWith('/api/campaign-wrapped/facts/')) {
      if (body.kind === 'moment') removed = body.counts ? [] : [body.id]
      if (body.kind === 'attendance') there = body.there === null ? {} : { [body.hero]: body.there }
    }
    const last = url.includes('range=last')
    const facts = new Map(chronicles.map((c) => [c.id, { version: 1 as const, savedAt: '', removed, attendance: c.id === 'c2' ? there : {}, downs: {}, ...(c.id === leftOut && { leftOut: true as const }) }]))
    const campaign = new URL(url, 'http://x').searchParams.get('campaign') || 'Harbour Run'
    const { tally } = campaignTally({ campaign, sessions: playedSessions(chronicles), evenings: [], speakers, names: { links: {} }, list, facts, found, range: last ? { kind: 'last', count: 1 } : { kind: 'all' }, unread: 0, outOfReach })
    return json({ campaigns: [{ name: 'Harbour Run', sessions: 2 }, { name: 'Hill Road', sessions: 1 }], tally })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const row = (title: string) =>
  screen.getAllByRole('button', { name: new RegExp(`^${title}`) }).find((button) => button.hasAttribute('aria-expanded'))!.closest('li')!
const open = async (title: string) => fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${title}`) }))
const undo = () => toasts.success.mock.calls.at(-1)![1].action.onClick()

describe('CampaignWrapped', () => {
  it('is not there, and asks nothing, while it is off', async () => {
    on = false
    const { container } = render(<CampaignWrapped />)
    await waitFor(() => expect(asked).toEqual(['/api/settings']))
    expect(container.innerHTML).toBe('')
  })

  it('counts a word the user types, shows the exchange, and takes one off for good or back', async () => {
    render(<CampaignWrapped />)
    fireEvent.change(await screen.findByLabelText('Count something your table says'), { target: { value: ' “lantern” ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add to the list' }))
    await waitFor(() => expect(row('lantern').textContent).toContain('2 times'))
    await open('lantern')
    expect(within(row('lantern')).getByText('Who has the lantern?', { exact: false })).toBeTruthy()

    fireEvent.click(within(row('lantern')).getAllByRole('button', { name: 'Take this one off' })[0])
    await waitFor(() => expect(row('lantern').textContent).toContain('1 time'))
    undo()
    await waitFor(() => expect(row('lantern').textContent).toContain('2 times'))

    fireEvent.click(within(row('lantern')).getByRole('button', { name: /lanterns \(heard 1 time\)/ }))
    await waitFor(() => expect(row('lantern').textContent).toContain('3 times'))
    expect(list.counters[0].wordings).toEqual(['lantern', 'lanterns'])

    fireEvent.click(within(row('lantern')).getByRole('checkbox', { name: 'Track: lantern' }))
    await waitFor(() => expect(row('lantern').textContent).toContain('Not being tracked'))
  })

  it('corrects who was there, and gives a voice its hero', async () => {
    render(<CampaignWrapped />)
    await open('Who turned up')
    fireEvent.click(screen.getByRole('button', { name: 'PC-Beta, Session 2: not there. Press to change' }))
    await screen.findByRole('button', { name: 'PC-Beta, Session 2: there. Press to change' })
    undo()
    await screen.findByRole('button', { name: 'PC-Beta, Session 2: not there. Press to change' })
    fireEvent.change(screen.getByLabelText('The hero guest-voice plays'), { target: { value: 'PC-Gamma' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('button', { name: /^PC-Gamma, Session 2/ })
    // Said by mistake: the voice is one Tomes asks about again.
    expect(screen.queryByRole('button', { name: 'PC-Beta is not a hero' }), 'the Speakers list says so').toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'PC-Gamma is not a hero' }))
    await screen.findByLabelText('The hero guest-voice plays')
    expect(screen.queryByRole('button', { name: /^PC-Gamma, Session 2/ })).toBeNull()
    expect(list.heroes).toEqual({})
  })

  it('goes down to the question once for each time it was opened to answer one', async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    const { rerender } = render(<CampaignWrapped toQuestion={1} />)
    await screen.findByLabelText('Sessions')
    await waitFor(() => expect(scroll).toHaveBeenCalledOnce())
    fireEvent.change(screen.getByLabelText('Campaign'), { target: { value: 'Hill Road' } })
    await waitFor(() => expect(asked.at(-1)).toContain('Hill+Road'))
    await screen.findByText('Things that happened')
    expect(scroll).toHaveBeenCalledOnce()
    rerender(<CampaignWrapped looks={1} toQuestion={2} />)
    expect(scroll, 'the page is about to be counted afresh').toHaveBeenCalledOnce()
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2))
  })

  it('says of nobody that they missed one when they only said little', async () => {
    const [, last] = chronicles
    const whole = last.groundedTranscript
    last.groundedTranscript = '[PC-Alpha (Player 1)] Yes.'
    render(<CampaignWrapped />)
    await screen.findByLabelText('Sessions')
    await waitFor(() => expect(row('Who turned up').textContent).toContain('Some said too little'))
    last.groundedTranscript = whole
  })

  it('adds up another range, and saves that one as a spreadsheet', async () => {
    render(<CampaignWrapped />)
    fireEvent.change(await screen.findByLabelText('Sessions'), { target: { value: 'last-1' } })
    await waitFor(() => expect(screen.getByRole('link', { name: 'Save as a spreadsheet' }).getAttribute('href')).toBe('/api/campaign-wrapped/csv?campaign=Harbour+Run&range=last&count=1'))
    await waitFor(() => expect(asked.at(-1)).toContain('range=last&count=1'))
  })

  it('shows the length of a session, the days between, and who is quoted, and looks for what is missing', async () => {
    render(<CampaignWrapped />)
    await open('Time between sessions')
    expect(row('Time between sessions').textContent).toContain('Before session 2 14 days')
    await open('Most quoted')
    expect(within(row('Most quoted')).getByText('Not the harp again.', { exact: false })).toBeTruthy()
    await open('Hours played')
    expect(row('Hours played').textContent).toContain("1 session doesn't say how long it was")
    fireEvent.click(within(row('Hours played')).getByRole('button', { name: 'Look in my recordings' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Filled in 1 session from its recording. No recording of 1 other session is left in Tomes.'))
  })

  it("says when a campaign's folder is out of reach", async () => {
    outOfReach = true
    render(<CampaignWrapped />)
    expect((await screen.findByRole('alert')).textContent).toContain("in a folder Tomes can't reach now")
  })

  it('shows the big numbers it knows, who talked the most and the jests, and says what it cannot count', async () => {
    render(<CampaignWrapped />)
    const glance = (await screen.findByText('sessions')).closest('dl')!
    expect(glance.textContent).toContain('sessions2')
    expect(glance.textContent).not.toMatch(/damage|natural/)
    expect(row('Natural 20s').textContent).toContain('Needs dice from Foundry')
    expect(row('Who talked the most').textContent).toContain('PC-Alpha')
    await open('Jests and best kills')
    expect(row('Jests and best kills').textContent).toContain('PC-Alpha argues with a door.')
    expect(row('Jests and best kills').textContent).toContain('Open up.')
    fireEvent.click(within(row('Jests and best kills')).getByRole('button', { name: 'Show gory moments' }))
    expect(row('Jests and best kills').textContent).toContain('None in these sessions.')
    expect(screen.getByText('Not available yet')).toBeTruthy()
  })

  it('says what to do first when it knows none of the voices', async () => {
    speakers = []
    render(<CampaignWrapped />)
    await screen.findByText('Start here')
    expect(row('Who turned up').textContent).toContain('Tomes heard 3 voices')
    for (const title of ['Who talked the most', 'Most quoted']) expect(row(title).textContent).toContain('Say who the voices are first, under Who turned up')
  })

  it('counts all sessions, and says so, until both ends of a range are filled in', async () => {
    render(<CampaignWrapped />)
    fireEvent.change(await screen.findByLabelText('Sessions'), { target: { value: 'last-1' } })
    await waitFor(() => expect(asked.at(-1)).toContain('range=last&count=1'))
    fireEvent.change(screen.getByLabelText('Sessions'), { target: { value: 'numbers' } })
    screen.getByText('Fill in both. Until then, all sessions are counted.')
    await waitFor(() => expect(asked.at(-1)).not.toContain('range=last'))
    fireEvent.change(screen.getByLabelText('from'), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('to'), { target: { value: '1' } })
    screen.getByText(/Use whole numbers from 1, the lower one first/)
    fireEvent.change(screen.getByLabelText('to'), { target: { value: '2' } })
    expect(screen.queryByText(/all sessions are counted/)).toBeNull()
    await waitFor(() => expect(asked.at(-1)).toContain('range=numbers'))
  })

  const read = (id: string, more: Partial<FoundMoments> = {}): FoundMoments => {
    const c = chronicles.find((x) => x.id === id)!
    return { version: 1, savedAt: '1', words: textId((c.originalTranscript ?? c.groundedTranscript)!), looked: Object.fromEntries(MOMENT_KINDS.map((k) => [k, 'all'])), moments: [], phrases: [], ...more }
  }

  it('has an AI read the sessions when asked, shows how far it is, and counts each as it comes in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<CampaignWrapped />)
    const button = await screen.findByRole('button', { name: 'Read 2 sessions' })
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    expect(screen.queryByText('Crimes')).toBeNull()
    fireEvent.click(button)
    await screen.findByText('Reading session 1 of 2')

    found.set('c1', read('c1', { moments: [{ what: 'crime', at: 1, from: 0, to: 2, who: ['PC-Beta'], result: 'war' }, { what: 'romance', at: 1, from: 1, to: 1, who: ['PC-Beta'], result: 'failed' }] }))
    reading = { ...reading!, sessions: { done: 1, total: 2 } }
    await vi.advanceTimersByTimeAsync(2000)
    await waitFor(() => expect(row('Crimes').textContent).toContain('1 time'))
    expect(row('Crimes').textContent).toContain('Mostly PC-Beta. Latest: session 1. Found in the 1 session read for it')
    expect(row('Romances').textContent).toContain('1 time')
    await open('Crimes')
    expect(row('Crimes').textContent).toContain('1 war crime')
    await open('Romances')
    expect(row('Romances').textContent).toContain("PC-Beta: didn't work")
    expect(row('Last words').textContent).toContain('None found in the 1 session read for it')

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    await screen.findByText('You stopped the reading. What was read before that is kept.')
    await screen.findByRole('button', { name: 'Read 1 session' })
    vi.useRealTimers()
  })

  it('reads a session the user kept the AI away from only at a press of its own', async () => {
    leftOut = 'c1'
    render(<CampaignWrapped />)
    await screen.findByText(/You kept the AI away from Session 1\. The free counts still include it/)
    const button = await screen.findByRole('button', { name: 'Read 1 session' })
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(sent).toMatchObject({ sessions: ['c2'] }))
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    const other = await screen.findByRole('button', { name: 'Read session 1 too' })
    await waitFor(() => expect(other.hasAttribute('disabled')).toBe(false))
    fireEvent.click(other)
    await waitFor(() => expect(sent).toMatchObject({ sessions: ['c1'] }))
  })

  it('says it waits for a chronicle only then, and which model reads in place of one that is gone', async () => {
    const now = { campaign: 'Harbour Run', sessions: { done: 0, total: 1 }, parts: null, message: null, spentUsd: 0 }
    reading = { ...now, state: 'starting' }
    const { rerender } = render(<CampaignWrapped />)
    await screen.findByText('Starting to read a session')
    expect(screen.queryByText(/Waiting for your chronicle/)).toBeNull()
    reading = { ...now, state: 'waiting' }
    rerender(<CampaignWrapped looks={1} />)
    await screen.findByText('Waiting for your chronicle to be written first')
    reading = { ...now, state: 'done', replaced: { from: 'old-model', to: 'new-model' } }
    rerender(<CampaignWrapped looks={2} />)
    await screen.findByText(/^old-model is no longer offered, so new-model answered instead/)
  })

  it('forgets the crimes of one who turned out to be no hero', async () => {
    list.heroes = { 'guest-voice': 'PC-Gamma' }
    found.set('c2', read('c2', { moments: [{ what: 'crime', at: 1, from: 0, to: 1, who: ['PC-Gamma'], result: 'petty' }, { what: 'crime', at: 1, from: 0, to: 1, who: ['PC-Gamma', 'PC-Beta'], result: 'petty' }, { what: 'promise', at: 1, from: 0, to: 1, who: ['PC-Gamma'], result: null }] }))
    render(<CampaignWrapped />)
    await screen.findByLabelText('Sessions')
    await waitFor(() => expect(row('Crimes').textContent).toContain('2 times'))
    await open('Who turned up')
    fireEvent.click(screen.getByRole('button', { name: 'PC-Gamma is not a hero' }))
    await waitFor(() => expect(row('Crimes').textContent).toContain('1 time'))
    expect(row('Crimes').textContent).not.toContain('PC-Gamma')
    expect(row('Promises').textContent).toContain('1 time')
  })

  it('says that an AI can tell who went down, too', async () => {
    render(<CampaignWrapped />)
    await screen.findByLabelText('Sessions')
    await waitFor(() => expect(row('Times each hero went down').textContent).toContain('Needs dice from Foundry, or an AI to read the session'))
    cleanup()
    found.set('c1', read('c1'))
    render(<CampaignWrapped />)
    await screen.findByLabelText('Sessions')
    await waitFor(() => expect(row('Times each hero went down').textContent).toContain('None found in the 1 session an AI has read'))
  })

  it('does not offer to read without an AI, and says why a reading failed', async () => {
    Object.assign(cost, { ready: false, said: 'It needs an AI: set one up in Settings first.' })
    reading = { campaign: 'Harbour Run', state: 'failed', sessions: { done: 0, total: 2 }, parts: null, message: 'The key was refused.', spentUsd: 0 }
    render(<CampaignWrapped />)
    await screen.findAllByRole('button', { name: 'Set one up' })
    expect(screen.getByRole('button', { name: 'Read 2 sessions' }).hasAttribute('disabled')).toBe(true)
    expect((await screen.findByRole('alert')).textContent).toContain('The key was refused.')
  })

  it('says which sessions the AI declined, and offers them again', async () => {
    found.set('c1', read('c1'))
    found.set('c2', read('c2', { looked: Object.fromEntries(MOMENT_KINDS.map((k) => [k, 'none'])) }))
    render(<CampaignWrapped />)
    await screen.findByText(/The AI declined to read 1 session, or gave no answer Tomes could use, so things may be missing there/)
    expect(row('Crimes').textContent).toContain('None found in the 1 session read for it')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try it again' }).hasAttribute('disabled')).toBe(false))
    screen.getByText('It uses your Claude plan.')
    fireEvent.click(screen.getByRole('button', { name: 'Try it again' }))
    await waitFor(() => expect(sent).toMatchObject({ sessions: ['c2'], again: true }))
  })

  it('offers another AI for what was declined, for its own price, at a press', async () => {
    others.push({ id: 'codex', provider: 'codex', label: 'Codex (your ChatGPT subscription)', short: 'Codex' })
    found.set('c1', read('c1'))
    found.set('c2', read('c2', { looked: Object.fromEntries(MOMENT_KINDS.map((k) => [k, 'none'])) }))
    render(<CampaignWrapped />)
    expect(((await screen.findByRole('combobox', { name: 'Try it with' })) as HTMLSelectElement).value).toBe('codex')
    const ask = screen.getByRole('button', { name: 'Ask it to read it' })
    await waitFor(() => expect(ask.hasAttribute('disabled')).toBe(false))
    expect(sent).toBeNull()
    fireEvent.click(ask)
    await waitFor(() => expect(sent).toMatchObject({ sessions: ['c2'], again: true, other: { provider: 'codex' } }))
  })

  it('says when the AI chosen for Wrapped is gone', async () => {
    Object.assign(cost, { ready: false, gone: 'Claude Code' })
    render(<CampaignWrapped />)
    expect((await screen.findAllByText(/You chose Claude Code for Campaign Wrapped, and it is not connected now/)).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Read 2 sessions' }).hasAttribute('disabled')).toBe(true)
  })

  it('says that a Wrapped needs no reading, what one adds, and where its AI is chosen', async () => {
    others.push({ id: 'claude-code', provider: 'claudeCode', label: 'Claude Code (your subscription)', short: 'Claude Code' })
    render(<CampaignWrapped />)
    await screen.findByRole('button', { name: 'Make a Wrapped of 2 sessions' })
    screen.getByText(/You can make one now: it needs no AI and costs nothing/)
    screen.getByText(/No AI has read these sessions yet\. .*cards for crimes, romances, promises and the funniest scenes/)
    screen.getByText(/You can make a Wrapped without this/)
    const tabs: unknown[] = []
    const listen = (e: Event) => tabs.push((e as CustomEvent).detail)
    window.addEventListener(SWITCH_TAB_EVENT, listen)
    fireEvent.click(await screen.findByRole('button', { name: 'Compare models in Settings' }))
    window.removeEventListener(SWITCH_TAB_EVENT, listen)
    expect(JSON.stringify(tabs)).toContain('settings')
  })

  it('sends nothing when the cost has changed since the page said it', async () => {
    render(<CampaignWrapped />)
    const button = await screen.findByRole('button', { name: 'Read 2 sessions' })
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    Object.assign(cost, { said: 'It costs about $1.20.' })
    fireEvent.click(button)
    await screen.findByText('It costs about $1.20.')
    expect(sent).toBeNull()
    fireEvent.click(button)
    await waitFor(() => expect(sent).toMatchObject({ sessions: ['c1', 'c2'], again: false }))
  })

  it('takes a correction back in the range that is on screen by then', async () => {
    list = { ...list, counters: [{ id: 'w1', name: 'lantern', wordings: ['lantern'], hero: null }] }
    render(<CampaignWrapped />)
    await open('lantern')
    fireEvent.click(within(row('lantern')).getAllByRole('button', { name: 'Take this one off' })[0])
    await waitFor(() => expect(row('lantern').textContent).toContain('1 time'))
    fireEvent.change(screen.getByLabelText('Sessions'), { target: { value: 'last-1' } })
    await waitFor(() => expect(asked.at(-1)).toContain('range=last'))
    undo()
    await waitFor(() => expect(asked.at(-1)).toMatch(/facts.*range=last/))
  })

  it('turns a counter into something to look for, and back', async () => {
    list = { ...list, counters: [{ id: 'w1', name: 'forget the horse', wordings: ['forget the horse'], hero: null }] }
    found.set('c1', read('c1'))
    found.set('c2', read('c2'))
    render(<CampaignWrapped />)
    await open('forget the horse')
    fireEvent.click(screen.getByRole('button', { name: 'Look for it happening instead' }))
    await waitFor(() => expect(row('forget the horse').textContent).toContain('No session has been read for this yet'))
    await screen.findByRole('button', { name: 'Read 2 sessions' })
    fireEvent.click(screen.getByRole('button', { name: 'Count the words instead' }))
    await waitFor(() => expect(row('forget the horse').textContent).toContain('Not heard in these sessions'))
  })

  it('says what laughs need while none are known', async () => {
    render(<CampaignWrapped />)
    await screen.findByText('Laughs round the table')
    expect(row('Laughs round the table').textContent).toContain('–')
    expect(row('Laughs round the table').textContent).toContain('Needs Listen for laughter, in Settings')
  })

  it('waits for both ends of a range', () => {
    expect(rangeOf('numbers', '3', '')).toBeNull()
    expect(rangeOf('numbers', '9', '10')).toEqual({ kind: 'numbers', from: 9, to: 10 })
    expect(rangeOf('dates', '2027-02-01', '2027-01-01')).toBeNull()
  })
})
