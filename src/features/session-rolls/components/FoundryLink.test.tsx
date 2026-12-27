// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { FoundryLinkState } from '@shared/contracts/foundryLink'

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('sonner', () => ({ toast }))
import { FoundryLink } from './FoundryLink'

const LINK = { id: 'l-1', origin: 'https://table-alpha.example', linkedAt: '2027-01-08T19:00:00Z' }
let state: FoundryLinkState
let received: { id: string; digest: string; state: string }[]

beforeEach(() => {
  state = { links: [], code: null }
  received = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const did = `${init?.method ?? 'GET'} ${url}`
    if (did === 'POST /api/foundry/code') state = { ...state, code: { code: 'K7QF2MXR', until: Date.now() + 600_000 } }
    if (did === 'DELETE /api/foundry/code') state = { ...state, code: null }
    if (did === 'DELETE /api/foundry/links/l-1') state = { ...state, links: [] }
    if (did === 'DELETE /api/foundry/received') {
      const { sessions } = JSON.parse(String(init!.body)) as { sessions: typeof received }
      const before = received.length
      received = received.filter((s) => !sessions.some((c) => c.id === s.id && c.digest === s.digest))
      return Response.json({ cleared: before - received.length })
    }
    if (did === 'GET /api/foundry/received') return Response.json({ sessions: received })
    return new Response(init?.method === 'DELETE' ? null : JSON.stringify(did.includes('code') ? state.code : state), { status: init?.method === 'DELETE' ? 204 : 200 })
  }))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('FoundryLink', () => {
  it('shows a code only when asked, with the port in front, and takes it back', async () => {
    render(<FoundryLink />)
    fireEvent.click(await screen.findByRole('button', { name: 'Link Foundry' }))
    await waitFor(() => expect(document.querySelector('[data-link-code]')?.textContent).toBe(`${location.port || 80}-K7QF-2MXR`))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('button', { name: 'Link Foundry' })).toBeTruthy()
  })

  it('says so by itself once Foundry has used the code', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    render(<FoundryLink />)
    fireEvent.click(await screen.findByRole('button', { name: 'Link Foundry' }))
    await waitFor(() => expect(document.querySelector('[data-link-code]')).toBeTruthy())
    state = { links: [LINK], code: null }
    await vi.advanceTimersByTimeAsync(2_100)
    await waitFor(() => expect(screen.getByText(LINK.origin)).toBeTruthy())
    expect(toast.success).toHaveBeenCalledTimes(1)
    // The sessions that waited in Foundry follow a moment later.
    state = { links: [{ ...LINK, lastReceivedAt: '2027-01-08T19:00:05Z' }], code: null }
    await vi.advanceTimersByTimeAsync(2_100)
    await waitFor(() => expect(screen.getByText(/^Last session came over/)).toBeTruthy())
    expect(toast.success).toHaveBeenCalledTimes(1)
  })

  it('clears what was read or left out, once agreed, and leaves what waits', async () => {
    received = [{ id: 'a', digest: '1', state: 'done' }, { id: 'b', digest: '2', state: 'left-out' }, { id: 'c', digest: '3', state: 'waiting' }]
    const agree = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    render(<FoundryLink />)
    expect(await screen.findByText('Kept from Foundry: 3 sessions (1 read, 1 left out, 1 waiting).')).toBeTruthy()
    const button = screen.getByRole('button', { name: 'Clear those read or left out' })
    fireEvent.click(button)
    expect(received).toHaveLength(3)
    fireEvent.click(button)
    expect(await screen.findByText('Kept from Foundry: 1 session (1 waiting).')).toBeTruthy()
    expect(received.map((s) => s.id)).toEqual(['c'])
    expect(agree.mock.calls[0][0]).toMatch(/^Clear 2 sessions from Tomes\?/)
  })

  it('says nothing of sessions while none came over', async () => {
    render(<FoundryLink />)
    await screen.findByRole('button', { name: 'Link Foundry' })
    expect(document.querySelector('[data-came-over]')).toBeNull()
  })

  it('removes a link', async () => {
    state = { links: [LINK], code: null }
    render(<FoundryLink />)
    fireEvent.click(await screen.findByRole('button', { name: 'Remove link' }))
    await waitFor(() => expect(screen.queryByText(LINK.origin)).toBeNull())
  })
})
