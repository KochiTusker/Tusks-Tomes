// @vitest-environment jsdom
// The runs in today's look; what they do is in ChronicleHome.test.tsx.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ServerSide } from '@/features/pipeline'
import { ChronicleHome } from './ChronicleHome'

vi.hoisted(() => localStorage.setItem('look', 'today'))

const job = (id: string, sessionNumber: number, state: string) => ({
  id, sessionNumber, state, kind: 'chronicle', phase: 'phase1_ground', done: 2, total: 8, startedAt: null, updatedAt: '2030-01-01T00:00:00Z',
  campaign: 'Campaign-Alpha', reason: null, resetsAt: null, questions: 0, held: false, spentUsd: 0, limitUsd: null,
})
let server: ServerSide

beforeEach(() => {
  const jobs = [job('job-a', 4, 'running'), job('job-b', 5, 'queued')]
  vi.stubGlobal('fetch', async (url: string) => {
    if (url === '/api/settings') return Response.json({ serverRuns: true, runSpendCapUsd: 0 })
    if (url === '/api/jobs') return Response.json({ jobs })
    if (url === '/api/chronicle-library') return Response.json({ chronicles: [] })
    return Response.json({ ...jobs.find((j) => url.endsWith(j.id)), run: {}, spend: null })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('shows one run in full, another with Show, and the form with New session', async () => {
  render(<ChronicleHome page={(s) => ((server = s), (<p>The form</p>))} />)
  const runs = await screen.findByTestId('running-now')
  expect(within(runs).getByRole('status').textContent).toContain('part 3 of 8')
  fireEvent.click(within(runs).getByRole('button', { name: /^Show/ }))
  expect(within(runs).getByRole('status').textContent).toBe('Starts when the run before it finishes')
  expect(server.stepAside).toBe(true)
  fireEvent.click(within(runs).getByRole('button', { name: 'New session' }))
  expect(server.stepAside).toBe(false)
})
