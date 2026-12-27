/** @vitest-environment jsdom */
// The "no AI connection" gate must follow the user's setup as it changes, not
// the state at first mount, and must stay quiet when every phase runs on a
// local runner (no connection is needed there).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { RoutingDocument } from '@/features/routing'

const m = vi.hoisted(() => ({
  options: [] as Array<{ id: string }>,
  routing: { version: 3, lastSelectedProvider: 'gemini' } as unknown,
  hasKey: false,
  local: false,
  subscribers: new Set<() => void>(),
}))

vi.mock('@/features/providers', () => ({
  fetchConfiguredCloudKeyOptions: vi.fn(async () => m.options),
  hasApiKey: () => m.hasKey,
  isLocalProvider: () => m.local,
  subscribeProviders: (fn: () => void) => {
    m.subscribers.add(fn)
    return () => m.subscribers.delete(fn)
  },
}))
vi.mock('@/features/routing', () => ({
  getRouting: vi.fn(async () => m.routing as RoutingDocument),
  ROUTABLE_PHASES: ['phase1', 'phase2', 'phase3', 'phase4', 'phase6'],
}))

import { useCloudKeyStatus } from './useCloudKeyStatus'
import { emitActiveProviderChanged, emitConnectionStatusChanged } from '@/platform/lib/appEvents'

beforeEach(() => {
  m.options = []
  m.routing = { version: 3, lastSelectedProvider: 'gemini' }
  m.hasKey = false
  m.local = false
  m.subscribers.clear()
})
afterEach(cleanup)

describe('useCloudKeyStatus', () => {
  it('reports a missing key when nothing is configured', async () => {
    const { result } = renderHook(() => useCloudKeyStatus())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(true))
  })

  it('stays quiet when an installed CLI is among the configured connections', async () => {
    m.routing = { version: 3, lastSelectedProvider: 'claudeCode' }
    m.options = [{ id: 'claudeCode' }]
    const { result } = renderHook(() => useCloudKeyStatus())
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.apiKeyMissing).toBe(false)
  })

  it('still warns when the routing names a CLI that is not installed', async () => {
    m.routing = { version: 3, lastSelectedProvider: 'claudeCode' }
    const { result } = renderHook(() => useCloudKeyStatus())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(true))
  })

  it('stays quiet when every phase runs on a local runner', async () => {
    const local = { target: 'local', modelId: 'x' }
    m.routing = {
      version: 3,
      lastSelectedProvider: 'gemini',
      perPhase: { phase1: local, phase2: local, phase3: local, phase4: local, phase6: local },
    }
    const { result } = renderHook(() => useCloudKeyStatus())
    await new Promise((r) => setTimeout(r, 20))
    expect(result.current.apiKeyMissing).toBe(false)
  })

  it('clears without a remount when the provider changes', async () => {
    const { result } = renderHook(() => useCloudKeyStatus())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(true))
    m.options = [{ id: 'claudeCode' }]
    act(() => emitActiveProviderChanged())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(false))
  })

  it('clears without a remount when a CLI finishes signing in', async () => {
    const { result } = renderHook(() => useCloudKeyStatus())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(true))
    m.options = [{ id: 'claudeCode' }]
    act(() => emitConnectionStatusChanged('claudeCode'))
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(false))
  })

  it('clears without a remount when a key is saved', async () => {
    const { result } = renderHook(() => useCloudKeyStatus())
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(true))
    m.options = [{ id: 'gemini-paid' }]
    act(() => m.subscribers.forEach((f) => f()))
    await waitFor(() => expect(result.current.apiKeyMissing).toBe(false))
    expect(result.current.paidKeyAvailable).toBe(true)
  })
})
