/** @vitest-environment jsdom */
// The two subscription panels' sign-in card (CliSignInCard), as a user meets
// it: what it says before the press, one step at a time after it, and no
// script or terminal named anywhere. The server's side of the conversation is
// stubbed at fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CliSignIn } from '@shared/contracts/providers'
import { ACTIVE_PROVIDER_CHANGED_EVENT, emitConnectionStatusChanged } from '@/platform/lib/appEvents'
import { ClaudeCodePanel } from './ClaudeCodePanel'
import { CodexPanel } from './CodexPanel'

let status: Record<string, unknown>
let signIn: CliSignIn
/** What the next POST to a sign-in route changes the state to. */
let next: CliSignIn
let posts: { url: string; body: unknown }[]

beforeEach(() => {
  status = { installed: false, version: null, authenticated: false, installsOnSignIn: true, models: [] }
  signIn = { state: 'idle' }
  posts = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    if (url.endsWith('/status')) return Response.json(status)
    if (method === 'DELETE') signIn = { state: 'idle' }
    if (method === 'POST') {
      posts.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      signIn = next
    }
    return Response.json(url.includes('/sign-') ? signIn : {})
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('signing in to Codex', () => {
  it('says what will happen before the press, in Docker, with no script or terminal', async () => {
    const { container } = render(<CodexPanel />)
    await screen.findByRole('button', { name: 'Sign in to Codex' })
    expect(screen.getByText(/The first time, this downloads Codex from OpenAI into Docker/)).toBeTruthy()
    expect(screen.getByText(/runs inside Docker with a sign-in of its own/)).toBeTruthy()
    expect(container.textContent).not.toMatch(/\.bat|\.command|tomes\.sh|terminal|npm|codex login/i)
  })

  it('goes from the download to the link and code, and says when it is signed in', async () => {
    next = { state: 'starting', downloading: true, seconds: 7 }
    render(<CodexPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to Codex' }))
    expect(await screen.findByText('Downloading Codex…')).toBeTruthy()
    expect(screen.getByText(/0:07 so far/)).toBeTruthy()
    signIn = { state: 'waiting', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' }
    expect(await screen.findByText('ABCD-12345', {}, { timeout: 3000 })).toBeTruthy()
    expect(screen.getByText('Codex is ready')).toBeTruthy()
    expect(screen.getByRole('link', { name: "Open ChatGPT's sign-in page" }).getAttribute('href')).toBe('https://auth.openai.com/codex/device')
    expect(screen.queryByLabelText('Sign-in code')).toBeNull()
    status = { ...status, installed: true, authenticated: true, version: '0.179.0' }
    signIn = { state: 'done' }
    expect(await screen.findByText('Signed in', {}, { timeout: 3000 })).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeTruthy()
  }, 10_000)

  it('copies the code', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    signIn = { state: 'waiting', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' }
    render(<CodexPanel />)
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('ABCD-12345')
  })

  it('on a computer without Codex, says to install it first', async () => {
    delete status.installsOnSignIn
    render(<CodexPanel />)
    expect(await screen.findByText(/has to be on this computer first/)).toBeTruthy()
    expect(screen.queryByText(/Docker/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sign in to Codex' })).toBeNull()
    status = { ...status, installed: true, version: '0.179.0' }
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(await screen.findByRole('button', { name: 'Sign in to Codex' })).toBeTruthy()
  })

  it('shows a lost connection only while it lasts', async () => {
    signIn = { state: 'waiting', url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' }
    render(<CodexPanel />)
    await screen.findByText('ABCD-12345')
    const answer = fetch
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('no connection'))))
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toBeTruthy()
    vi.stubGlobal('fetch', answer)
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull(), { timeout: 3000 })
  }, 10_000)

  it('stays signed in when the check itself fails, and says so when nobody is', async () => {
    status = { ...status, probeFailed: 'the check timed out', authenticated: true }
    render(<CodexPanel />)
    expect(await screen.findByText('Signed in')).toBeTruthy()
    cleanup()
    status = { ...status, authenticated: false }
    render(<CodexPanel />)
    expect(await screen.findByText(/couldn't check Codex just now/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in to Codex' })).toBeTruthy()
  })

  it('follows a sign-out made elsewhere when the row is asked to check again', async () => {
    status = { ...status, installed: true, authenticated: true }
    render(<CodexPanel />)
    await screen.findByText('Signed in')
    status = { ...status, authenticated: false }
    act(() => emitConnectionStatusChanged('codex'))
    expect(await screen.findByRole('button', { name: 'Sign in to Codex' })).toBeTruthy()
  })
})

describe('signing in to Claude Code', () => {
  it('opens the link, then takes the code, and shows why one was refused', async () => {
    signIn = { state: 'waiting', url: 'https://claude.ai/oauth/authorize?x=1' }
    render(<ClaudeCodePanel />)
    const link = await screen.findByRole('link', { name: "Open Claude's sign-in page" })
    expect(link.getAttribute('href')).toBe('https://claude.ai/oauth/authorize?x=1')
    next = { state: 'waiting', url: 'https://claude.ai/oauth/authorize?x=1', message: "That's the link, not the code." }
    fireEvent.change(screen.getByLabelText('Sign-in code'), { target: { value: ' https://claude.ai/x ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/That's the link, not the code/)
    expect(posts).toEqual([{ url: '/api/claude-code/sign-in/code', body: { code: 'https://claude.ai/x' } }])
  })

  it('sends a code without the line breaks copied with it, and keeps one the server could not take', async () => {
    signIn = { state: 'waiting', url: 'https://claude.ai/oauth/authorize?x=1' }
    render(<ClaudeCodePanel />)
    const box = await screen.findByLabelText('Sign-in code') as HTMLInputElement
    const answer = fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) =>
      init?.method === 'POST' ? Response.json({ error: 'Not that one.' }, { status: 400 }) : answer(url, init)))
    fireEvent.change(box, { target: { value: 'abc def#ghi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Not that one/)
    expect(box.value).toBe('abc def#ghi')
    vi.stubGlobal('fetch', answer)
    next = { state: 'checking', url: 'https://claude.ai/oauth/authorize?x=1' }
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await waitFor(() => expect(posts.at(-1)?.body).toEqual({ code: 'abcdef#ghi' }))
    await waitFor(() => expect(box.value).toBe(''))
  })

  it('shows why a sign-in failed beside the button that gets a new link', async () => {
    signIn = { state: 'failed', message: "That code didn't work." }
    render(<ClaudeCodePanel />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/That code didn't work/)
    expect(screen.getByRole('button', { name: 'Get a new link' })).toBeTruthy()
  })
})

it('tells the rest of the page when the failsafe is switched on, which may cost something', async () => {
  const told = vi.fn()
  window.addEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, told)
  render(<ClaudeCodePanel />)
  fireEvent.click(await screen.findByRole('checkbox', { name: /Explicit-content failsafe/ }))
  await waitFor(() => expect(told).toHaveBeenCalledOnce())
  window.removeEventListener(ACTIVE_PROVIDER_CHANGED_EVENT, told)
  localStorage.clear()
})
