// @vitest-environment jsdom
//
// The dice of a session as the user meets them: nothing while the feature is
// off; a Dice tab only where there are dice; the turns to check one by one;
// undo; a name changed afterwards. The server is an in-memory copy.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { SessionRollsRecord } from '@shared/contracts/sessionRolls'
import { readRollFile } from '@shared/rolls/rollFile'
import { settledTurns, totalsByOwner } from '@shared/rolls/settledTurns'
import { recordOf } from '../lib/evening'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
import { DiceWaiting } from './DiceWaiting'
import { DeskLibraryWithDice, SessionsWithDice } from './SessionsWithDice'

/** Three goes: two damage rolls for one hit; a natural 20 that was said and
 *  lost; a monster. And a thrown lamp that is only heard. */
const HEAD = 'session,id,clock,seconds,event,who,player,roll,with,total,natural,target,hp_before,hp_after,refers_to,whispered,note'
const CSV = [
  HEAD,
  's1,start,,0,start,,GM-Alpha,,,,,,,,,,"Tusk session file version 1, foundry, started 2027-01-08 19:00:00 UTC"',
  's1,a1,,60,roll,PC-Alpha,Player-One,attack,Longsword,18,12,Ogre-One,,,,,',
  's1,a2,,62,roll,PC-Alpha,Player-One,attack,Longsword,12,6,Ogre-One,,,,,',
  's1,d1,,70,roll,PC-Alpha,Player-One,damage,Longsword,10,,Ogre-One,,,,,',
  's1,d2,,72,roll,PC-Alpha,Player-One,damage,Longsword,13,,Ogre-One,,,,,',
  's1,b1,,400,roll,PC-Beta,Player-Two,attack,Shortbow,27,20,Ogre-One,,,,,',
  's1,b2,,410,roll,PC-Beta,Player-Two,damage,Shortbow,9,,Ogre-One,,,,,',
  's1,b3,,415,damage,,GM-Alpha,,,9,,Ogre-One,59,50,,,',
  's1,m1,,700,roll,Ogre-One,GM-Alpha,attack,Greatclub,26,20,PC-Alpha,,,,,',
  's1,m2,,710,roll,Ogre-One,GM-Alpha,damage,Greatclub,30,,PC-Alpha,,,,,',
  's1,m3,,715,damage,,GM-Alpha,,,30,,PC-Alpha,40,10,,,',
  's1,end,,720,end,,,,,184,,,,,,,12 rows in this session',
].join('\r\n')

function anEvening(): SessionRollsRecord {
  const check = readRollFile(CSV)
  if (!check.ok) throw new Error(check.reason)
  const owners = new Map([['PC-Alpha', 'PC-Alpha (Player-One)'], ['PC-Beta', 'PC-Beta (Player-Two)'], ['Ogre-One', 'dm']])
  const fact = (who: string, at: number, kind: 'damage' | 'hits', number: number, said: string) => ({ who, at, facts: [{ fact: kind, number, said, by: who, at }] })
  return {
    version: 1,
    savedAt: '2027-01-09T00:00:00Z',
    ...recordOf(
      { chronicle: { id: 'c-one', campaign: 'Harbour Run' }, fileName: 'dice.csv', session: check.sessions[0], transcript: { cues: [], times: 'order', offset: 0, sure: true } as never },
      { turns: [fact('PC-Alpha', 65, 'hits', 1, 'One of them hits'), fact('PC-Beta', 900, 'damage', 4, 'I throw the lamp, four')], parts: 1, unread: 0, rejected: 0, model: 'small-model' },
      { speakers: [{ label: 'PC-Alpha (Player-One)' }, { label: 'PC-Beta (Player-Two)' }], matches: [], owners, dm: null } as never,
    ),
  }
}

let on: boolean
let keepPlayers: boolean
let record: SessionRollsRecord | null
let names: { links: Record<string, string> }
let version: number
let arrived: { state: string; test: boolean }[] = []
let second: boolean
beforeEach(() => {
  on = true
  keepPlayers = false
  record = anEvening()
  names = { links: { 'Ogre-One': 'dm' } }
  version = 0
  second = false
  localStorage.clear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })
    if (url === '/api/settings') return json({ sessionRolls: on, sharePlayerNames: keepPlayers })
    if (url === '/api/foundry/received') return json({ sessions: arrived })
    if (url === '/api/chronicle-library') {
      const summary = { createdAt: '2027-01-09T10:00:00Z', campaign: 'Harbour Run', wordCount: 3, hasExtras: true, hasCondensed: true, hasGroundedTranscript: true, hasChronicle: true }
      return json({ chronicles: [{ ...summary, id: 'c-one', sessionNumber: 4 }, { ...summary, id: 'c-two', sessionNumber: 5 }] })
    }
    if (url.startsWith('/api/chronicle-library/')) {
      return json({
        id: url.split('/').at(-1), createdAt: '2027-01-09T10:00:00Z', campaign: 'Harbour Run', sessionNumber: 4, chronicle: 'The long story.',
        condensed: { narrative: 'The short story.', bulletPoints: [] }, extras: { quotes: [{ speaker: 'PC-Beta', line: 'Duck!', kind: 'funny' }], jests: [], gore: [] }, groundedTranscript: 'All that was said.',
      })
    }
    if (url.startsWith('/api/session-rolls/names')) return json(body ? (names = { links: body.links }) : names)
    if (init?.method === 'DELETE') return (record = null), new Response(null, { status: 204 })
    if (url === '/api/session-rolls' && body) return (record = { ...body, savedAt: `v${++version}` }), json({ id: 'e1' })
    if (url === '/api/session-rolls') {
      if (!record) return json({ evenings: [] })
      const turns = settledTurns(record)
      const review = turns.filter((t) => t.status === 'review').length
      const e1 = { ...record, id: 'e1', review, counted: turns.length - review }
      return json({ evenings: second ? [e1, { ...e1, id: 'e2' }] : [e1] })
    }
    return json(record)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const asked = (part: string) => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes(part)).length
const total = () => Object.fromEntries(totalsByOwner(settledTurns(record!)).map((t) => [t.owner, t.rolled]))
async function openSession(n = 4) {
  render(<SessionsWithDice openAt={null} />)
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`Harbour Run — Session ${n}`) }))
  await screen.findByRole('tab', { name: 'Chronicle' })
}
async function openDice() {
  await openSession()
  fireEvent.click(await screen.findByRole('tab', { name: 'Dice' }))
  await screen.findByText('Damage this session')
}
const turn = () => document.querySelector<HTMLElement>('[data-dice-turn]')!

describe('the dice of a session', () => {
  it('are nowhere while the feature is off, and nothing is asked about them', async () => {
    on = false
    render(<DiceWaiting onOpen={() => {}} />)
    await openSession()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Chronicle', 'Short version', 'Quotes', 'Transcript'])
    expect(screen.queryByText(/dice|Foundry/i)).toBeNull()
    expect(asked('session-rolls')).toBe(0)
  })

  it('have a tab only in a session that has them; another can be given a file', async () => {
    await openSession(5)
    await waitFor(() => expect(asked('session-rolls')).toBeGreaterThan(0))
    expect(screen.queryByRole('tab', { name: 'Dice' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Add a Foundry file' })).toHaveLength(2)
    fireEvent.click(screen.getAllByRole('button', { name: 'Add a Foundry file' })[0])
    expect(await screen.findByRole('button', { name: 'Choose the file' })).toBeTruthy()
  })

  it('open on the totals, with what the players did worth a mention and never the DM', async () => {
    await openDice()
    const lines = [...document.querySelectorAll('[data-dice-totals] li')].map((li) => li.textContent)
    expect(lines).toEqual(['PC-Beta9', 'PC-Alpha0', 'The DM30'])
    expect(screen.getByText(/Biggest single hit/).textContent).toBe('Biggest single hit: 9, PC-Beta, Shortbow')
    expect(screen.getByText(/Natural 20s/).textContent).toBe('Natural 20s to hit: PC-Beta (1)')
    expect(screen.getByText('2 turns to check.')).toBeTruthy()
  })

  it('name the players too when Settings keeps their names in', async () => {
    keepPlayers = true
    await openDice()
    await waitFor(() => expect(document.querySelector('[data-dice-totals]')?.textContent).toContain('PC-Beta (Player-Two)9'))
    expect(screen.getByText(/Natural 20s/).textContent).toBe('Natural 20s to hit: PC-Beta (Player-Two) (1)')
  })

  it('are checked one turn after another, with the rolls labelled beside the words, and undone', async () => {
    await openDice()
    fireEvent.click(screen.getByRole('button', { name: 'Check 2 turns' }))
    expect(turn().textContent).toMatch(/PC-Alpha, Longsword/)
    expect(turn().textContent).toMatch(/One of them hits/)
    expect(turn().textContent).toMatch(/To hit: 18 and 12/)
    expect(turn().textContent).toMatch(/Damage: 10 and 13/)
    expect(document.activeElement?.textContent).toBe('PC-Alpha, Longsword')

    expect(within(turn()).getByRole<HTMLButtonElement>('button', { name: 'Pick the damage' }).disabled).toBe(true)
    fireEvent.click(within(turn()).getByRole('button', { name: /^13/ }))
    fireEvent.click(within(turn()).getByRole('button', { name: 'Count 13' }))
    // On to the next: only heard, so the amount is filled in from the words.
    await waitFor(() => expect(turn().textContent).toMatch(/no dice belong to it/))
    expect(total()).toMatchObject({ 'PC-Alpha (Player-One)': 13 })
    expect(screen.getByLabelText<HTMLInputElement>(/How much damage was it/).value).toBe('4')
    expect(screen.getByRole('status').textContent).toMatch(/PC-Alpha: 13 damage counts/)

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(turn().textContent).toMatch(/PC-Alpha, Longsword/))
    expect(total()).toMatchObject({ 'PC-Alpha (Player-One)': 0 })
    fireEvent.click(screen.getByRole('button', { name: 'No damage counted' }))
    await waitFor(() => expect(turn().textContent).toMatch(/no dice belong to it/))
    fireEvent.click(screen.getByRole('button', { name: 'Count 4' }))
    expect(await screen.findByText('Every turn is settled.')).toBeTruthy()
    expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 13, 'PC-Alpha (Player-One)': 0 })
  })

  it('have one answer for words another reading heard a little later, changed or taken back', async () => {
    const [heard] = settledTurns(record!).filter((t) => t.reason === 'only-said')
    const earlier = heard.id.replace(String(Math.round(heard.seconds)), String(Math.round(heard.seconds) - 30))
    record!.decisions = { [earlier]: { of: [], damageRolls: null, rolled: 4 } }
    await openDice()
    expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 13 })
    // The one of PC-Beta's turns that has no weapon.
    const openIt = async () => {
      await waitFor(() => expect(document.querySelector('[data-every-turn]')).toBeTruthy())
      const list = document.querySelector<HTMLElement>('[data-every-turn]')!
      fireEvent.click(within(list).getAllByRole('button', { name: /^PC-Beta(?!$|, Shortbow)/ })[0]!)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Every turn' }))
    await openIt()
    fireEvent.change(screen.getByLabelText(/How much damage was it/), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: 'Count 6' }))
    await waitFor(() => expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 15 }))
    await openIt()
    fireEvent.click(screen.getByRole('button', { name: 'Take my answer back' }))
    await waitFor(() => expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 9 }))
    expect(record!.decisions).toEqual({})
  })

  it('leave a skipped turn open, and take a number none of the dice show', async () => {
    await openDice()
    fireEvent.click(screen.getByRole('button', { name: 'Check 2 turns' }))
    fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip it' }))
    expect(await screen.findByText('2 turns to check.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Check 2 turns' }))
    fireEvent.click(screen.getByRole('button', { name: 'It was another number' }))
    fireEvent.change(screen.getByLabelText(/How much damage was it/), { target: { value: '21' } })
    expect(screen.getByRole('button', { name: 'Count 21' })).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText(/How much damage was it/), { key: 'Enter' })
    await waitFor(() => expect(total()).toMatchObject({ 'PC-Alpha (Player-One)': 21 }))
  })

  it('show every turn with why, where a counted one can be changed and changed back', async () => {
    await openDice()
    fireEvent.click(screen.getByRole('button', { name: 'Every turn' }))
    const list = document.querySelector<HTMLElement>('[data-every-turn]')!
    expect(within(list).getAllByRole('listitem')).toHaveLength(4)
    fireEvent.click(within(list).getByRole('button', { name: /PC-Beta, Shortbow/ }))
    expect(within(turn()).getByRole('button', { name: /^9/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'No damage counted' }))
    await waitFor(() => expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 0 }))
    fireEvent.click(await screen.findByRole('button', { name: /PC-Beta, Shortbow/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Take my answer back' }))
    await waitFor(() => expect(total()).toMatchObject({ 'PC-Beta (Player-Two)': 9 }))
    fireEvent.click(screen.getByRole('button', { name: 'Back to every turn' }))
    fireEvent.click(screen.getByRole('button', { name: 'To check (2)' }))
    expect(within(document.querySelector<HTMLElement>('[data-every-turn]')!).getAllByRole('listitem')).toHaveLength(2)
  })

  it('move with a name that is changed, without asking an AI, and keep the answers', async () => {
    await openDice()
    fireEvent.change(screen.getByLabelText('Who is PC-Beta?'), { target: { value: 'dm' } })
    await waitFor(() => expect(total()).toMatchObject({ dm: 39 }))
    expect(names.links).toMatchObject({ 'PC-Beta': 'dm' })
    expect(document.querySelector('[data-dice-totals]')!.textContent).toMatch(/The DM39/)
  })

  it('go with their tab when they are removed, and the session stays', async () => {
    vi.stubGlobal('confirm', () => true)
    await openDice()
    fireEvent.click(screen.getByRole('button', { name: 'Remove these dice' }))
    await waitFor(() => expect(screen.queryByRole('tab', { name: 'Dice' })).toBeNull())
    expect(screen.getByText('The long story.')).toBeTruthy()
  })

  it('are all there when an evening was added in two halves', async () => {
    second = true
    await openSession()
    fireEvent.click(await screen.findByRole('tab', { name: 'Dice' }))
    await waitFor(() => expect(screen.getAllByText('Damage this session')).toHaveLength(2))
    expect(screen.getAllByRole('heading', { name: /^Dice of .*2027.*, 4 turns$/ })).toHaveLength(2)
  })

  it('can be removed when their chronicle was deleted', async () => {
    record!.chronicleIds = ['c-gone']
    render(<SessionsWithDice openAt={null} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove these dice' }))
    await waitFor(() => expect(document.querySelector('[data-dice-left-behind]')).toBeNull())
  })
})

describe('adding a file in the Desk Library', () => {
  it('never carries one session over to the next, nor to the job itself', async () => {
    window.scrollTo = vi.fn()
    const props = { visible: true, openAt: null, jobs: [], onAdd: vi.fn() }
    render(<DeskLibraryWithDice {...props} />)
    const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))
    const title = () => screen.queryByRole('heading', { level: 1 })?.textContent
    for (const [n, label] of [[4, 'Change the Foundry file'], [5, 'Add a Foundry file']] as const) {
      await press(new RegExp(`^Harbour Run, session ${n}`))
      await press('More')
      await press(label)
      await press('All sessions')
    }
    // Close goes back to the session a file was asked for from.
    await press(/^Add dice from Foundry/)
    await press('Close')
    expect(title()).toBeUndefined()
    await press(/^Harbour Run, session 5/)
    await press('More')
    await press('Add a Foundry file')
    await press('Close')
    await waitFor(() => expect(title()).toBe('Harbour Run, session 4'))
    expect(asked('chronicle-library/c-two')).toBeGreaterThan(2)
  })
})

describe('the line that says turns are waiting', () => {
  it('counts the sessions that came over from Foundry, tests aside, and opens them', async () => {
    arrived = [{ state: 'waiting', test: false }, { state: 'waiting', test: false }, { state: 'waiting', test: true }, { state: 'done', test: false }]
    const onOpen = vi.fn()
    render(<DiceWaiting onOpen={onOpen} />)
    fireEvent.click(await screen.findByRole('button', { name: '2 sessions came over from Foundry: read the dice' }))
    expect(onOpen).toHaveBeenCalledWith(null)
    arrived = []
  })

  it('opens the session, or goes for good', async () => {
    const onOpen = vi.fn()
    const { unmount } = render(<DiceWaiting onOpen={onOpen} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Harbour Run, session 4: 2 dice turns to check' }))
    expect(onOpen).toHaveBeenCalledWith('c-one')
    fireEvent.click(screen.getByRole('button', { name: /Don't remind me/ }))
    expect(document.querySelector('[data-dice-waiting]')).toBeNull()
    unmount()
    render(<DiceWaiting onOpen={onOpen} />)
    await waitFor(() => expect(asked('session-rolls')).toBeGreaterThan(1))
    expect(document.querySelector('[data-dice-waiting]')).toBeNull()
  })

  it('takes the user straight to the Dice tab', async () => {
    render(<SessionsWithDice openAt={{ chronicleId: 'c-one', tab: 'dice' }} />)
    expect(await screen.findByText('Damage this session')).toBeTruthy()
  })
})
