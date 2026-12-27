// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { copiesIn } from '@shared/rolls/copies'

let on: boolean
vi.mock('../hooks/useSessionRollsOn', () => ({ useSessionRollsOn: () => on }))
import { FromFoundry } from './FromFoundry'

const FROM = 'https://table-alpha.example'
const example = (name: string) => copiesIn(readFileSync(`test/fixtures/rolls/${name}`, 'utf8'))!
const sessions = example('three-sessions.csv')
const opener = { postMessage: vi.fn() }
let added: { url: string; body: string }[]
let refuse: string | null

beforeEach(() => {
  on = true
  added = []
  refuse = null
  Object.defineProperty(window, 'opener', { value: opener, configurable: true })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const copy = copiesIn(String(init.body))![0]
    if (copy.session === refuse) return new Response(JSON.stringify({ error: 'No room.' }), { status: 507 })
    added.push({ url, body: String(init.body) })
    return new Response(JSON.stringify({ session: copy.session, rows: copy.ids.length }))
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const say = (data: unknown, source: unknown = opener) =>
  act(() => void window.dispatchEvent(Object.assign(new Event('message'), { data, origin: FROM, source })))
const press = async (name: string) => {
  const button = screen.getByRole<HTMLButtonElement>('button', { name })
  await waitFor(() => expect(button.disabled).toBe(false), { timeout: 2_000 })
  fireEvent.click(button)
}
const offer = (csvs: unknown[]) => say({ tusk: 'sessions', sessions: csvs })

describe('FromFoundry', () => {
  it('names who asks and what, and adds nothing before the user agrees', async () => {
    render(<FromFoundry />)
    expect(opener.postMessage).toHaveBeenCalledWith({ tusk: 'ready' }, '*')
    offer(sessions.map((s) => s.csv))
    expect(screen.getByText(FROM)).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(added).toEqual([])
    await press('Add them to Tomes')
    await screen.findByText(/3 sessions added/)
    expect(added.every((a) => a.url === `/api/foundry/received?from=${encodeURIComponent(FROM)}`)).toBe(true)
    expect(opener.postMessage).toHaveBeenLastCalledWith({ tusk: 'received', receipts: sessions.map((s) => ({ session: s.session, rows: s.ids.length })) }, { targetOrigin: FROM })
  })

  it('tells Foundry only about the ones that were stored', async () => {
    refuse = sessions[1].session
    render(<FromFoundry />)
    offer(sessions.map((s) => s.csv))
    await press('Add them to Tomes')
    await screen.findByText(/2 sessions added.*1 session could not be added: No room/)
    const [{ receipts }] = opener.postMessage.mock.lastCall!
    expect(receipts.map((r: { session: string }) => r.session)).toEqual([sessions[0].session, sessions[2].session])
  })

  it('offers the ones it can read and says how many it cannot', async () => {
    render(<FromFoundry />)
    offer([sessions[0].csv, sessions[1].csv.split('\r\n').slice(0, 2).join('\r\n')])
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText(/1 more session can't be read/)).toBeTruthy()
  })

  it('takes no click in the moment it comes to the front', async () => {
    render(<FromFoundry />)
    offer([sessions[0].csv])
    const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Add it to Tomes' })
    expect(button().disabled).toBe(true)
    await waitFor(() => expect(button().disabled).toBe(false), { timeout: 2_000 })
    fireEvent(window, new Event('focus'))
    expect(button().disabled).toBe(true)
  })

  it('cannot have its offer swapped while the user is reading it', async () => {
    render(<FromFoundry />)
    offer([sessions[0].csv])
    offer(sessions.map((s) => s.csv))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(added).toEqual([])
    expect(screen.getByRole('status').textContent).toMatch(/Nothing was added/)
  })

  it.each([[[]], [['a,b\n1,2']], [[42]], [Array(201).fill(sessions[0].csv)]])('refuses what is not from the recorder', async (csvs) => {
    render(<FromFoundry />)
    offer(csvs)
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/could not read/))
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('listens only to the page that opened it, and only while switched on', () => {
    const view = render(<FromFoundry />)
    say({ tusk: 'sessions', sessions: [sessions[0].csv] }, {})
    expect(screen.queryByRole('button')).toBeNull()
    view.unmount()
    vi.clearAllMocks()
    on = false
    render(<FromFoundry />)
    expect(screen.getByRole('status').textContent).toMatch(/Switch on Dice from Foundry/)
    offer([sessions[0].csv])
    expect(screen.queryByRole('button')).toBeNull()
    expect(opener.postMessage).not.toHaveBeenCalled()
  })
})
