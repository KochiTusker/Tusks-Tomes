/** @vitest-environment jsdom */
// The Library in the Desk look: the list and its search, a session on a page
// of its own, an edit that is never dropped, and the jobs beside the list.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SavedChronicle } from '../lib/chronicleLibrary'
import type { DeskLibraryProps } from './DeskLibrary'

const lib = vi.hoisted(() => ({
  listChronicles: vi.fn(),
  findChronicles: vi.fn(),
  getChronicle: vi.fn(),
  updateChronicle: vi.fn(),
  deleteChronicle: vi.fn(),
}))
vi.mock('../lib/chronicleLibrary', () => ({ ...lib, CHRONICLE_LIBRARY_EVENT: 'sbts:chronicle-library-changed' }))
const toast = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { REWRITE_JOB } from '../lib/reforgeLaunch'
import { DeskLibrary } from './DeskLibrary'

const record = (n: number, more: Partial<SavedChronicle> = {}): SavedChronicle => ({
  id: `s${n}`,
  createdAt: `2026-01-0${n}T10:00:00.000Z`,
  campaign: 'Place-Alpha',
  sessionNumber: n,
  chronicle: `# Title ${n}\n\nPC-Alpha went in.\nThen out.`,
  ...more,
})
let saved: SavedChronicle[]
const summary = (c: SavedChronicle) => ({
  ...c,
  title: `Title ${c.sessionNumber}`,
  wordCount: 5,
  hasExtras: !!c.extras,
  hasCondensed: !!c.condensed,
  hasGroundedTranscript: !!c.groundedTranscript,
  hasChronicle: !!c.chronicle,
})

beforeEach(() => {
  window.scrollTo = vi.fn()
  saved = [
    record(1),
    record(2, {
      groundedTranscript: '(PC-Alpha) Hello.',
      extras: { quotes: [{ speaker: 'PC-Beta', line: 'No.', kind: 'funny' }], jests: ['a jest'], gore: [] },
      condensed: { narrative: 'One page of it.', bulletPoints: [], quickRecap: { narrative: 'In short.', bulletPoints: ['A point'] } },
    }),
  ]
  lib.listChronicles.mockImplementation(async () => saved.map(summary))
  lib.findChronicles.mockImplementation(async (words: string) =>
    saved.filter((c) => c.chronicle.includes(words)).map((c) => ({ ...summary(c), found: `around ${words}` })),
  )
  lib.getChronicle.mockImplementation(async (id: string) => saved.find((c) => c.id === id)!)
  lib.updateChronicle.mockImplementation(async (id: string, patch: object) => ({ ...saved.find((c) => c.id === id)!, ...patch }))
  lib.deleteChronicle.mockImplementation(async (id: string) => {
    saved = saved.filter((c) => c.id !== id)
    window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed'))
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const user = userEvent.setup()
const press = (name: string | RegExp) => user.click(screen.getByRole('button', { name }))
const rows = () => [...document.querySelectorAll('[data-saved-session]')].map((r) => r.getAttribute('data-saved-session'))
const props: DeskLibraryProps = {
  visible: true,
  openAt: null,
  onAdd: vi.fn(),
  jobs: [{ id: REWRITE_JOB, title: 'Write a chronicle again', about: 'One of yours.', page: <input aria-label="Paste it" /> }],
}
async function openSession(n: number) {
  await user.click(await screen.findByRole('button', { name: new RegExp(`^Place-Alpha, session ${n}`) }))
  await screen.findByRole('heading', { level: 1, name: `Title ${n}` })
}

describe('the list', () => {
  it('says what will be here, with the way to add one, while there are none', async () => {
    saved = []
    render(<DeskLibrary {...props} />)
    await screen.findByRole('heading', { name: 'Your sessions will be here' })
    expect(screen.queryByRole('searchbox')).toBeNull()
    await press('Add a session')
    expect(props.onAdd).toHaveBeenCalled()
  })

  it('finds sessions by their words, says when none has them, and shows all again', async () => {
    saved[1].chronicle += ' lantern'
    render(<DeskLibrary {...props} />)
    const box = await screen.findByRole('searchbox', { name: 'Search sessions, people or places' })
    expect(rows()).toEqual(['s1', 's2'])
    await user.type(box, 'lantern')
    await waitFor(() => expect(rows()).toEqual(['s2']))
    expect(screen.getByText('around lantern')).toBeTruthy()
    await user.type(box, 'zzz')
    await screen.findByText('No session mentions that. Try a shorter word.')
    await user.clear(box)
    expect(rows()).toEqual(['s1', 's2'])
  })

  it('starts a long list with twenty, so the other jobs stay in reach, and searches them all', async () => {
    saved = Array.from({ length: 25 }, (_, i) => record(i + 1, { createdAt: '2026-01-02T10:00:00.000Z' }))
    saved[24].chronicle += ' lantern'
    render(<DeskLibrary {...props} />)
    const box = await screen.findByRole('searchbox', { name: 'Search sessions, people or places' })
    expect(rows()).toHaveLength(20)
    await user.type(box, 'lantern')
    await waitFor(() => expect(rows()).toEqual(['s25']))
    expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull()
    await user.clear(box)
    await press('Show all 25 sessions')
    expect(rows()).toHaveLength(25)
    expect(document.activeElement?.textContent).toContain('session 21')
  })

  it('offers to try again when the sessions could not be read, and reads them again on each visit', async () => {
    lib.listChronicles.mockRejectedValueOnce(new Error('no'))
    const { rerender } = render(<DeskLibrary {...props} />)
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(rows()).toEqual(['s1', 's2']))
    rerender(<DeskLibrary {...props} visible={false} />)
    saved.push(record(3))
    rerender(<DeskLibrary {...props} />)
    await waitFor(() => expect(rows()).toEqual(['s1', 's2', 's3']))
  })

  it('tells two of the same session apart by when each was saved', async () => {
    saved = [record(1), { ...record(1), id: 'again', createdAt: '2026-01-05T10:00:00.000Z' }, record(2)]
    render(<DeskLibrary {...props} />)
    await screen.findByText('Place-Alpha, session 2')
    expect(screen.getAllByText(/^Saved /)).toHaveLength(2)
  })
})

describe('one session', () => {
  it('shows only the parts it has, and every short version in one tab', async () => {
    render(<DeskLibrary {...props} />)
    await openSession(1)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Chronicle'])
    // Its own heading is the page's title, not said twice.
    expect(screen.getAllByText('Title 1')).toHaveLength(2)
    await press('All sessions')
    await openSession(2)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Chronicle', 'Short version', 'Quotes', 'Transcript'])
    await user.click(screen.getByRole('tab', { name: 'Short version' }))
    expect(screen.getByText('One page of it.')).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Quick recap' }))
    expect(screen.getByText('A point')).toBeTruthy()
    await user.click(screen.getByRole('tab', { name: 'Quotes' }))
    expect(screen.getByText('a jest')).toBeTruthy()
  })

  it('takes one quote or jest out for good, with Undo, and brings one back from the folded list', async () => {
    lib.updateChronicle.mockImplementation(async (_id: string, patch: object) => (saved[1] = { ...saved[1], ...patch }))
    saved[1] = { ...saved[1], extras: { quotes: ['Never.', 'No.', 'Maybe the goose.'].map((line) => ({ speaker: 'PC-Beta', line, kind: 'funny' as const })), jests: ['a jest'], gore: [], exchanges: { 'a jest': [{ speaker: 'PC-Alpha', line: 'Whose hat?' }, { speaker: 'PC-Beta', line: 'Yours.' }] } } }
    const quotes = () => saved[1].extras!.quotes.map((q) => q.line)
    render(<DeskLibrary {...props} openAt={{ chronicleId: 's2', tab: 'quotes' }} />)
    await user.click(await screen.findByRole('button', { name: 'Remove: PC-Beta: "No."' }))
    await waitFor(() => expect(quotes()).toEqual(['Never.', 'Maybe the goose.']))
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove: PC-Beta: "Maybe the goose."'))
    const [, { action }] = toast.success.mock.lastCall!
    expect(action.label).toBe('Undo')
    act(() => action.onClick())
    await waitFor(() => expect(quotes()).toEqual(['Never.', 'No.', 'Maybe the goose.']))

    await press('Remove: a jest')
    await press('Remove: PC-Beta: "Never."')
    await waitFor(() => expect(screen.getByText('Removed (2)')).toBeTruthy())
    expect(saved[1].extras).toMatchObject({ jests: [] })
    expect(saved[1].extras!.exchanges).toBeUndefined()
    expect(screen.queryByRole('heading', { name: 'Jests' })).toBeNull()
    await user.click(screen.getByText('Removed (2)'))
    await press('Bring back: a jest')
    await waitFor(() => expect(saved[1].extras!.jests).toEqual(['a jest']))
    expect(saved[1].extras!.exchanges!['a jest']).toHaveLength(2)
    expect(await screen.findByText('Removed (1)')).toBeTruthy()
  })

  it('says when a removal was not saved, and shows the entry still', async () => {
    lib.updateChronicle.mockRejectedValueOnce(new Error('the disk is full'))
    render(<DeskLibrary {...props} openAt={{ chronicleId: 's2', tab: 'quotes' }} />)
    await user.click(await screen.findByRole('button', { name: 'Remove: a jest' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save the change: the disk is full"))
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Remove: a jest' })).toBeTruthy()
  })

  it('copies the lines said behind a jest with it', async () => {
    saved[1].extras!.exchanges = { 'a jest': [{ speaker: 'PC-Alpha', line: 'Whose hat?' }, { speaker: 'PC-Beta', line: 'Yours.' }] }
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(<DeskLibrary {...props} />)
    await openSession(2)
    await user.click(screen.getByRole('tab', { name: 'Quotes' }))
    await press('Copy')
    expect(copied.mock.calls[0][0]).toMatch(/a jest.*Whose hat\?.*Yours\./)
  })

  it('copies what is ticked for the app it is going to', async () => {
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(<DeskLibrary {...props} />)
    await openSession(2)
    await user.click(screen.getByText('Copy for WhatsApp or Discord'))
    await user.click(screen.getByRole('checkbox', { name: 'Quotes' }))
    await press('Copy for WhatsApp')
    expect(copied).toHaveBeenLastCalledWith(
      '*Place-Alpha, session 2: Title 2*\n\n*Quick recap*\nIn short.\n\n- A point\n\n*Quotes*\n*PC-Beta:* "No."',
    )
    expect(screen.getByLabelText('The message').textContent).toBe(copied.mock.lastCall?.[0])
    expect(screen.getByText('Copied')).toBeTruthy()
    await user.click(screen.getByRole('radio', { name: 'Discord' }))
    expect(screen.queryByText('Copied')).toBeNull()
    await press('Copy for Discord')
    expect(copied.mock.lastCall?.[0]).toMatch(/^## Place-Alpha, session 2: Title 2\n\n### Quick recap\n/)
    for (const name of ['Quick recap', 'Quotes']) await user.click(screen.getByRole('checkbox', { name }))
    expect(screen.getByText('Tick what to send.')).toBeTruthy()
  })

  it('gives a long session to Discord in messages it takes, each copied by itself', async () => {
    saved[0].chronicle = `# Title 1\n\n${Array(60).fill('PC-Alpha counted the steps aloud, and PC-Beta did not listen.').join('\n\n')}`
    const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    render(<DeskLibrary {...props} />)
    await openSession(1)
    await user.click(screen.getByText('Copy for WhatsApp or Discord'))
    await user.click(screen.getByRole('radio', { name: 'Discord' }))
    expect(screen.getByText('Too long for one Discord message, so it comes in 2. Paste them in order.')).toBeTruthy()
    await press('Copy 2 of 2')
    expect(copied.mock.lastCall?.[0]).toBe(screen.getByLabelText('Message 2 of 2').textContent)
    copied.mockRejectedValueOnce(new Error('no'))
    await press('Copy 1 of 2')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getAllByText('Copied')).toHaveLength(1)
  })

  it('opens a session whose file lacks parts, and fetches no picture its text names', async () => {
    const broken = { extras: {}, condensed: { narrative: 'Short.', quickRecap: {} }, campaign: undefined, chronicle: '# Title 3\n\nText ![x](https://example.com/x.png)' }
    saved.push({ ...record(3), ...broken } as unknown as SavedChronicle)
    render(<DeskLibrary {...props} />)
    await user.click(await screen.findByRole('button', { name: /^Session 3/ }))
    await screen.findByRole('heading', { level: 1, name: 'Title 3' })
    expect(document.querySelector('img')).toBeNull()
    for (const name of ['Short version', 'Quotes']) await user.click(screen.getByRole('tab', { name }))
    await user.click(screen.getByText('Copy for WhatsApp or Discord'))
    expect(screen.getAllByRole('checkbox')).toHaveLength(2)
    await press('More')
    await press('Delete the session')
    expect(screen.getByText(/Delete Session 3\?/)).toBeTruthy()
  })

  it('opens at the tab asked for, and goes back to the list when the menu asks', async () => {
    const { rerender } = render(<DeskLibrary {...props} openAt={{ chronicleId: 's2', tab: 'transcript' }} />)
    expect((await screen.findByRole('tab', { name: 'Transcript' })).getAttribute('aria-selected')).toBe('true')
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: null }} />)
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('keeps an edit while another page is open, and never drops it unasked', async () => {
    const { rerender } = render(<DeskLibrary {...props} />)
    await openSession(2)
    await press('Edit')
    const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Chronicle text' })
    await user.type(box(), ' More.')
    const typed = box().value
    await user.click(screen.getByRole('tab', { name: 'Quotes' }))
    await user.click(screen.getByRole('tab', { name: 'Chronicle' }))
    expect(box().value).toBe(typed)
    rerender(<DeskLibrary {...props} visible={false} />)
    expect(screen.queryByRole('textbox', { name: 'Chronicle text' })).toBeNull()
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: null }} />)
    expect(box().value).toBe(typed)
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: 's1' }} />)
    await press('All sessions')
    await press('More')
    await press(/^Write it again/)
    expect(toast.info).toHaveBeenCalledTimes(3)
    expect(box().value).toBe(typed)
    await press('Save')
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledWith('s2', { chronicle: typed }))
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Chronicle text' })).toBeNull())
    expect(screen.getByText(/Then out\. More\./)).toBeTruthy()
    await press('All sessions')
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('leaves an editor nothing was changed in without asking', async () => {
    render(<DeskLibrary {...props} />)
    await openSession(1)
    await press('Edit')
    await press('All sessions')
    expect(toast.info).not.toHaveBeenCalled()
    await openSession(2)
    expect(screen.queryByRole('textbox', { name: 'Chronicle text' })).toBeNull()
  })

  it('asks before deleting, and goes back to the list after', async () => {
    render(<DeskLibrary {...props} />)
    await openSession(1)
    await press('More')
    await press('Delete the session')
    expect(document.activeElement?.textContent).toBe('Keep it')
    await press('Keep it')
    expect(lib.deleteChronicle).not.toHaveBeenCalled()
    await press('More')
    await press('Delete the session')
    await press('Delete it')
    await waitFor(() => expect(rows()).toEqual(['s2']))
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('lets go of an unsaved edit with the session it was in, once that is deleted', async () => {
    const { rerender } = render(<DeskLibrary {...props} />)
    await openSession(1)
    await press('Edit')
    await user.type(screen.getByRole('textbox', { name: 'Chronicle text' }), ' More.')
    await press('More')
    await press('Delete the session')
    await press('Delete it')
    await waitFor(() => expect(rows()).toEqual(['s2']))
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: 's2' }} />)
    await screen.findByRole('heading', { level: 1, name: 'Title 2' })
    expect(toast.info).not.toHaveBeenCalled()
  })

  it('says an edit is open when a button on another page asks for a job', async () => {
    const { rerender } = render(<DeskLibrary {...props} />)
    await openSession(1)
    await press('Edit')
    await user.type(screen.getByRole('textbox', { name: 'Chronicle text' }), ' More.')
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: null, job: REWRITE_JOB }} />)
    expect(toast.info).toHaveBeenCalledOnce()
    expect(document.querySelector<HTMLElement>(`[data-job-page="${REWRITE_JOB}"]`)!.hidden).toBe(true)
    await press('Cancel')
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: null, job: REWRITE_JOB }} />)
    expect(document.querySelector<HTMLElement>(`[data-job-page="${REWRITE_JOB}"]`)!.hidden).toBe(false)
  })

  it('stays when it could not be deleted', async () => {
    lib.deleteChronicle.mockRejectedValue(new Error('no'))
    render(<DeskLibrary {...props} />)
    await openSession(1)
    await press('More')
    await press('Delete the session')
    await press('Delete it')
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByRole('heading', { level: 1, name: 'Title 1' })).toBeTruthy()
  })

  it('shows the last one pressed, whichever is read first', async () => {
    let first: (c: SavedChronicle) => void = () => {}
    lib.getChronicle.mockImplementationOnce(() => new Promise((done) => (first = done)))
    const { rerender } = render(<DeskLibrary {...props} openAt={{ chronicleId: 's1' }} />)
    rerender(<DeskLibrary {...props} openAt={{ chronicleId: 's2' }} />)
    await screen.findByRole('heading', { level: 1, name: 'Title 2' })
    first(saved[0])
    await Promise.resolve()
    expect(screen.queryByRole('heading', { level: 1, name: 'Title 1' })).toBeNull()
  })

  it('closes its More menu with Escape and with a press elsewhere', async () => {
    render(<DeskLibrary {...props} />)
    await openSession(1)
    const more = screen.getByRole('button', { name: 'More' })
    await user.click(more)
    await user.keyboard('{Escape}')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(more)
    await user.click(more)
    await user.click(screen.getByRole('heading', { level: 1, name: 'Title 1' }))
    expect(more.getAttribute('aria-expanded')).toBe('false')
  })
})

describe('the other jobs', () => {
  it('open on a page of their own and keep what is in them', async () => {
    render(<DeskLibrary {...props} />)
    await screen.findByText('Place-Alpha, session 1')
    const job = document.querySelector<HTMLElement>(`[data-job-page="${REWRITE_JOB}"]`)!
    expect(job.hidden).toBe(true)
    await press(/^Write a chronicle again/)
    expect(document.activeElement).toBe(within(job).getByRole('heading', { level: 2 }))
    await user.type(screen.getByRole('textbox', { name: 'Paste it' }), 'half typed')
    await user.click(within(job).getByRole('button', { name: 'All sessions' }))
    expect(job.hidden).toBe(true)
    await press(/^Write a chronicle again/)
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Paste it' }).value).toBe('half typed')
  })

  it.each([
    ['ended while another page was open', false],
    ['was switched off', true],
  ])('leave the list to come back to when one %s', async (_name, off) => {
    let leave: (to?: { chronicleId: string; tab: string }) => boolean = () => false
    const job = { id: 'x', title: 'Add dice', about: 'From a file.', page: (go: typeof leave) => ((leave = go), 'Reading') }
    const { rerender } = render(<DeskLibrary {...props} jobs={[job]} />)
    await user.click(await screen.findByRole('button', { name: /^Add dice/ }))
    const list = () => document.querySelector<HTMLElement>('[data-library-list]')!
    expect(list().hidden).toBe(true)
    rerender(<DeskLibrary {...props} jobs={[job]} visible={false} />)
    if (!off) act(() => expect(leave({ chronicleId: 's1', tab: 'chronicle' })).toBe(false))
    rerender(<DeskLibrary {...props} jobs={off ? [] : [job]} />)
    expect(list().hidden).toBe(false)
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('Write it again hands the session on', async () => {
    const asked = vi.fn()
    window.addEventListener('sbts:reforge-chronicle', asked)
    render(<DeskLibrary {...props} />)
    await openSession(2)
    await press('More')
    await press(/^Write it again/)
    window.removeEventListener('sbts:reforge-chronicle', asked)
    expect((asked.mock.calls[0][0] as CustomEvent).detail).toEqual({ id: 's2' })
    expect(document.querySelector<HTMLElement>(`[data-job-page="${REWRITE_JOB}"]`)!.hidden).toBe(false)
  })
})
