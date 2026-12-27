/** @vitest-environment jsdom */
// The header of a Connections row and the panel inside it read one status: a
// fresh status announced by the panel (Recheck, or a finished sign-in) must
// re-run the row's probe, so the header never keeps a stale "Couldn't check".
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ConnectionRow } from './ConnectionRow'
import type { ConnectionProbeResult } from '@/features/providers/lib/connections'
import { CONNECTION_STATUS_CHANGED_EVENT, emitConnectionStatusChanged } from '@/platform/lib/appEvents'

afterEach(cleanup)

const unknown: ConnectionProbeResult = { state: 'unknown', detail: 'could not check' }
const connected: ConnectionProbeResult = { state: 'connected', detail: 'CLI 1.0, signed in.' }

describe('ConnectionRow', () => {
  it('re-runs its probe when its own panel announces a fresh status', async () => {
    const probe = vi.fn<() => Promise<ConnectionProbeResult>>().mockResolvedValueOnce(unknown).mockResolvedValue(connected)
    render(
      <ConnectionRow name="Claude Code" connection="claudeCode" probe={probe}>
        <p>panel</p>
      </ConnectionRow>,
    )
    await waitFor(() => expect(screen.getByText("Couldn't check")).toBeTruthy())
    act(() => emitConnectionStatusChanged('claudeCode'))
    await waitFor(() => expect(screen.getByText('Connected')).toBeTruthy())
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('keeps the fresher result when the first probe answers late', async () => {
    let answerFirst: (r: ConnectionProbeResult) => void = () => {}
    const slowFirst = new Promise<ConnectionProbeResult>((resolve) => {
      answerFirst = resolve
    })
    const probe = vi.fn<() => Promise<ConnectionProbeResult>>().mockReturnValueOnce(slowFirst).mockResolvedValue(connected)
    render(
      <ConnectionRow name="Claude Code" connection="claudeCode" probe={probe}>
        <p>panel</p>
      </ConnectionRow>,
    )
    act(() => emitConnectionStatusChanged('claudeCode'))
    await waitFor(() => expect(screen.getByText('Connected')).toBeTruthy())
    await act(async () => answerFirst(unknown))
    expect(screen.queryByText("Couldn't check")).toBeNull()
    expect(screen.getByText('Connected')).toBeTruthy()
  })

  it('ignores a status announced for another connection', async () => {
    const probe = vi.fn<() => Promise<ConnectionProbeResult>>().mockResolvedValue(unknown)
    render(
      <ConnectionRow name="Claude Code" connection="claudeCode" probe={probe}>
        <p>panel</p>
      </ConnectionRow>,
    )
    await waitFor(() => expect(screen.getByText("Couldn't check")).toBeTruthy())
    act(() => emitConnectionStatusChanged('codex'))
    expect(probe).toHaveBeenCalledTimes(1)
  })

  it('asks its panel to check too when it is asked to', async () => {
    const probe = vi.fn<() => Promise<ConnectionProbeResult>>().mockResolvedValue(connected)
    const heard = vi.fn()
    window.addEventListener(CONNECTION_STATUS_CHANGED_EVENT, heard)
    render(
      <ConnectionRow name="Claude Code" connection="claudeCode" probe={probe}>
        <p>panel</p>
      </ConnectionRow>,
    )
    await screen.findByText('Connected')
    fireEvent.click(screen.getByTitle('Check again'))
    await waitFor(() => expect(probe).toHaveBeenCalledTimes(2))
    expect(heard).toHaveBeenCalledOnce()
    window.removeEventListener(CONNECTION_STATUS_CHANGED_EVENT, heard)
  })
})
