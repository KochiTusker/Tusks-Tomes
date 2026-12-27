// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { LaughterAnswer } from '@shared/contracts/laughter'
import type { SessionManifest } from '@/features/transcription/lib/sessionsClient'
import { SessionLaughs } from './SessionLaughs'

const manifest = {
  sessionId: 'session-alpha',
  participants: [
    { discordUserId: 'a', discordDisplayName: 'PC-Alpha', utterances: [] },
    { discordUserId: 'b', discordDisplayName: 'PC-Beta', utterances: [] },
  ],
} as unknown as SessionManifest

function answerWith(answer: LaughterAnswer) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(answer))))
  return render(<SessionLaughs manifest={manifest} />)
}

const report = (tableLaughs: Array<{ startMs: number; endMs: number; userIds: string[] }>, oneTrack = false): LaughterAnswer => ({
  state: 'ready',
  report: { version: 1, transcribedAt: null, listened: ['a', 'b'], oneTrack, laughs: [], tableLaughs },
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SessionLaughs', () => {
  it('lists when the table laughed and who did', async () => {
    answerWith(report([{ startMs: 3_725_000, endMs: 3_727_000, userIds: ['b', 'a'] }]))
    expect(await screen.findByText(/The table laughed once/)).toBeTruthy()
    expect(screen.getByText('1:02:05').parentElement?.textContent).toBe('1:02:05 PC-Beta, PC-Alpha')
  })

  it('names nobody when one track holds everyone', async () => {
    answerWith(report([{ startMs: 0, endMs: 1_000, userIds: ['a'] }], true))
    expect((await screen.findByText('0:00:00')).parentElement?.textContent).toBe('0:00:00 the table')
  })

  it('says when it is still listening, and when nothing was found', async () => {
    answerWith({ state: 'looking', report: null })
    expect(await screen.findByText('Listening for laughter…')).toBeTruthy()
    cleanup()
    answerWith(report([]))
    expect(await screen.findByText(/No shared laughs were found/)).toBeTruthy()
  })

  it('fills in by itself when the laughs are found while it is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { container } = answerWith({ state: 'none', report: null })
      await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
      expect(container.textContent).toBe('')
      vi.mocked(fetch).mockResolvedValue(new Response(JSON.stringify(report([]))))
      await vi.advanceTimersByTimeAsync(6_000)
      expect(await screen.findByText(/No shared laughs were found/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows nothing while the switch is off', async () => {
    const { container } = answerWith({ state: 'off', report: null })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container.textContent).toBe('')
  })
})
