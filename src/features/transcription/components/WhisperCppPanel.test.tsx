/** @vitest-environment jsdom */
// Where a whisper.cpp build cannot run (the status says so), the panel gives
// the reason and asks for nothing; otherwise it offers its two path boxes.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { probeWhisperCpp } from '@/features/providers'
import { WhisperCppPanel } from './WhisperCppPanel'

const status = (body: object) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WhisperCppPanel', () => {
  it('shows only the reason where it cannot run', async () => {
    status({ unavailable: true, configured: false, summary: 'It cannot run here.' })
    const { container } = render(<WhisperCppPanel />)
    await screen.findByText('It cannot run here.')
    expect(container.querySelectorAll('input, button')).toHaveLength(0)
    expect(await probeWhisperCpp()).toEqual({ state: 'unavailable', detail: 'It cannot run here.' })
  })

  it('offers the two path boxes where it can', async () => {
    status({ configured: false, summary: 'Not set up.' })
    const { container } = render(<WhisperCppPanel />)
    await screen.findByText('Not set up.')
    expect(container.querySelectorAll('input')).toHaveLength(2)
  })
})
