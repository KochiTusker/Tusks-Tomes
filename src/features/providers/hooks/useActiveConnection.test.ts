/** @vitest-environment jsdom */
// Every screen that names the AI in use reads it here, so it has to keep up
// with a sign-in without a reload.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { ProvidersSummary } from '@shared/engine/providers/providerSettings'
import { CONNECTION_STATUS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { useActiveConnection } from './useActiveConnection'

const server = vi.hoisted(() => ({ summary: (): Promise<unknown> => Promise.resolve(null), routing: {} as object }))
vi.mock('@shared/engine/providers/providerSettings', () => ({ getProvidersSummary: () => server.summary(), subscribeProviders: () => () => {} }))
vi.mock('@shared/engine/routing/routing', () => ({ getRouting: async () => server.routing }))

const summary = (configured: string[], signedIn: string[] = []) => ({ configured, signedIn }) as unknown as ProvidersSummary
const changed = () => act(async () => void window.dispatchEvent(new Event(CONNECTION_STATUS_CHANGED_EVENT)))

beforeEach(() => {
  server.routing = { lastSelectedProvider: null }
})
afterEach(() => cleanup())

it('moves to a plan as soon as somebody signs in, and names the plans there are', async () => {
  server.summary = async () => summary(['gemini', 'claudeCode'])
  const { result } = renderHook(() => useActiveConnection())
  expect(result.current.hasLoaded).toBe(false)
  await waitFor(() => expect(result.current.active?.id).toBe('gemini-paid'))
  expect(result.current.plans).toEqual([])
  server.summary = async () => summary(['gemini', 'claudeCode'], ['claudeCode'])
  await changed()
  expect(result.current.active?.id).toBe('claude-code')
  expect(result.current.plans.map((p) => p.id)).toEqual(['claude-code'])
})

it('keeps the newest answer when an older one comes in late', async () => {
  let late = (_: ProvidersSummary) => {}
  server.summary = () => new Promise((resolve) => (late = resolve))
  const { result } = renderHook(() => useActiveConnection())
  server.summary = async () => summary(['gemini', 'claudeCode'], ['claudeCode'])
  await changed()
  await act(async () => late(summary(['gemini'])))
  expect(result.current.active?.id).toBe('claude-code')
})

it('says when the AI that is set is not connected here', async () => {
  server.routing = { lastSelectedProvider: 'codex' }
  server.summary = async () => summary(['gemini'])
  const { result } = renderHook(() => useActiveConnection())
  await waitFor(() => expect(result.current).toMatchObject({ notConnected: true, active: { id: 'codex' } }))
})
