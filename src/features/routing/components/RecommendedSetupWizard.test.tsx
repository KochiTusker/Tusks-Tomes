// @vitest-environment jsdom
// Guided setup when something goes wrong part way, and with a plan in place of a key. The whole way through in a
// real browser is docker/qa/ui/tests/84-only-an-openrouter-key.spec.mjs.
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RecommendedSetupWizard } from './RecommendedSetupWizard'

let sent: string[]
let keyWorks: boolean
let tried: Promise<void> | undefined
let routingSaves: boolean
let signedIn: boolean
let routing: { lastSelectedProvider: string; perPhase: Record<string, { cloudProvider: string }> } | null

beforeEach(() => {
  sent = []
  keyWorks = true
  tried = undefined
  routingSaves = true
  signedIn = false
  routing = null
  // jsdom has no scrolling.
  Element.prototype.scrollTo ??= () => {}
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (method !== 'GET') sent.push(`${method} ${url}`)
    if (url.endsWith('/test')) await tried
    if (url.endsWith('/test')) return Response.json(keyWorks ? { ok: true } : { ok: false, error: 'The key was refused.' })
    if (url === '/api/routing' && method === 'PUT' && !routingSaves) return Response.json({ error: 'disk' }, { status: 500 })
    if (url === '/api/routing' && method === 'PUT') routing = JSON.parse(String(init?.body))
    if (url === '/api/codex/sign-in') {
      if (method === 'POST') signedIn = true
      return Response.json({ state: signedIn ? 'done' : 'idle' })
    }
    const codex = { installed: signedIn, version: signedIn ? '1.0' : null, authenticated: signedIn }
    if (url === '/api/codex/status') return Response.json({ ...codex, installsOnSignIn: true })
    if (url === '/api/system/cli-detect') {
      return Response.json({ claudeCode: { installed: false, version: null, authenticated: false }, codex, restartRequired: false })
    }
    if (url === '/api/addons') return Response.json({ addons: [{ name: 'audio-addon', enabled: true }] })
    if (url === '/api/providers') return Response.json({ configured: [] })
    return method === 'GET' ? Response.json({}, { status: 404 }) : Response.json({})
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const press = async (name: string) => userEvent.click(await screen.findByRole('button', { name }))
const box = () => screen.findByLabelText('Your OpenRouter API key')

async function toTheKey() {
  render(<RecommendedSetupWizard open onOpenChange={() => {}} />)
  await screen.findByText('What we found on this machine')
  for (let i = 0; i < 3; i += 1) await press('Next')
}
async function applyFromTheKey() {
  for (let i = 0; i < 3; i += 1) await press('Next')
  await press('Apply')
}

it('says a key was refused where it is typed, with nothing saved', async () => {
  keyWorks = false
  await toTheKey()
  await press('Next')
  expect((await screen.findByRole('alert')).textContent).toContain('Paste your OpenRouter key first.')
  await userEvent.type(await box(), 'mistyped')
  await press('Next')
  expect((await screen.findByRole('alert')).textContent).toContain('The key was refused. The key has not been saved.')
  expect(sent).toEqual(['POST /api/providers/openrouter/test'])
  await userEvent.type(await box(), '-again')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('keeps a key as soon as it works, and Back still reaches it', async () => {
  await toTheKey()
  await userEvent.type(await box(), 'placeholder')
  await press('Next')
  await screen.findByText(/Choose the Input folder/)
  expect(sent).toEqual(['POST /api/providers/openrouter/test', 'PUT /api/providers/openrouter'])
  await press('Back')
  expect(await box()).toHaveProperty('value', '')
  await press('Next')
  await screen.findByText(/Choose the Input folder/)
  expect(sent).toHaveLength(2)
})

it('stays where it is while a key is being tried', async () => {
  let answer = () => {}
  tried = new Promise((resolve) => { answer = resolve })
  await toTheKey()
  await userEvent.type(await box(), 'placeholder')
  await press('Next')
  await screen.findByRole('button', { name: 'Trying the key…' })
  expect(screen.getByRole('button', { name: 'Back' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('radio', { name: /Google Gemini/ })).toHaveProperty('disabled', true)
  expect(await box()).toHaveProperty('disabled', true)
  await press('Close')
  answer()
  await screen.findByText(/Choose the Input folder/)
})

it('says so when it is closed with a key that was never tried', async () => {
  const warned = vi.spyOn(toast, 'warning')
  await toTheKey()
  await userEvent.type(await box(), 'placeholder')
  await press('Close')
  expect(warned).toHaveBeenCalledWith(expect.stringContaining('Your OpenRouter key was not saved.'))
  expect(sent).toEqual([])
})

it('goes back to the summary when a later step stops, and does not repeat the ones done', async () => {
  routingSaves = false
  await toTheKey()
  await userEvent.type(await box(), 'placeholder')
  await applyFromTheKey()
  await screen.findByText(/Set-up stopped here/)
  routingSaves = true
  await press('Back to the summary')
  await press('Apply')
  await screen.findByText('All done.')
  expect(sent.filter((s) => s === 'PUT /api/providers/openrouter')).toHaveLength(1)
  expect(sent.filter((s) => s === 'PUT /api/routing')).toHaveLength(2)
})

it('signs in to a plan right there, and needs no key to use it for everything', async () => {
  render(<RecommendedSetupWizard open onOpenChange={() => {}} />)
  await screen.findByText('What we found on this machine')
  await press('Next')
  await press('Next')
  const codex = screen.getByRole('radio', { name: /Codex/ })
  expect(codex).toHaveProperty('disabled', true)
  await press('Sign in to Codex…')
  // Its own steps, from here: nobody is sent to Settings.
  const steps = await screen.findByRole('list')
  await userEvent.click(await within(steps).findByRole('button', { name: 'Sign in to Codex' }))
  await vi.waitFor(() => expect(codex).toHaveProperty('checked', true))
  expect(codex).toHaveProperty('disabled', false)
  await press('Next')
  await userEvent.click(await screen.findByRole('radio', { name: /No key: my ChatGPT plan does everything/ }))
  expect(screen.queryByLabelText('Your OpenRouter API key')).toBeNull()
  await applyFromTheKey()
  await screen.findByText('All done.')
  expect(sent).toEqual(['POST /api/codex/sign-in', 'PUT /api/routing'])
  expect(routing?.lastSelectedProvider).toBe('codex')
  expect(Object.values(routing?.perPhase ?? {}).map((p) => p.cloudProvider)).toEqual(Array(5).fill('codex'))
})
