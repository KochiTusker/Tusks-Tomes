// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LaughterAddOn } from './LaughterAddOn'

let laughter = false
let answer: () => Promise<Response>
const status = () => new Response(JSON.stringify({ config: { laughter } }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  laughter = false
})

async function pressed() {
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => (init?.method === 'PUT' ? answer() : status())))
  render(<LaughterAddOn />)
  const box = screen.getByRole<HTMLInputElement>('switch', { name: 'Listen for laughter' })
  expect(box.checked).toBe(false)
  await userEvent.click(box)
  return box
}

it('says it is fetching the model until that is done, then stays on', async () => {
  let done = () => {}
  answer = () => new Promise((resolve) => { done = () => { laughter = true; resolve(status()) } })
  const box = await pressed()
  expect(screen.getByRole('status').textContent).toMatch(/Fetching the sound model/)
  expect(box.disabled).toBe(true)
  done()
  await waitFor(() => expect(box.disabled).toBe(false))
  expect(box.checked).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()
})

it('says how long it takes before it is switched on', () => {
  vi.stubGlobal('fetch', vi.fn(async () => status()))
  render(<LaughterAddOn />)
  expect(screen.getByText(/Allow half an hour or more for a long evening with six people/)).toBeTruthy()
})

it('goes back to off when the model cannot be fetched', async () => {
  answer = async () => new Response(JSON.stringify({ error: 'offline' }), { status: 502 })
  const box = await pressed()
  await waitFor(() => expect(box.checked).toBe(false))
  expect(box.disabled).toBe(false)
})
