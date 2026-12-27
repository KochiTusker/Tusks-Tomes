/** @vitest-environment jsdom */
// The Markdown auto-save tells the server which file this chronicle's last
// save wrote, so the next one goes to that file and to no other run's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { toast } from 'sonner'
import { ChronicleView } from './ChronicleView'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const FILE = 'Sessions/Campaign-Alpha/Campaign-Alpha - Session 3 (2).md'
let saves: Array<{ body: { content: string; ownPath?: string; ownMark?: string }; answer: (more?: object) => void }>

beforeEach(() => {
  saves = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (!String(url).endsWith('/api/chronicle/save')) return Promise.resolve(Response.json({}))
    return new Promise<Response>((resolve) =>
      saves.push({
        body: JSON.parse(String(init!.body)),
        answer: (more) => resolve(Response.json({ ok: true, path: FILE, mark: 'mark-1', keptOther: true, ...more })),
      }),
    )
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const view = (over: Partial<ComponentProps<typeof ChronicleView>> = {}) => (
  <ChronicleView campaign="Campaign-Alpha" sessionNumber={3} chronicle="PC-Alpha rests." extras={null} condensed={null} onReset={() => {}} {...over} />
)
const condensed = (narrative: string) => ({ narrative, bulletPoints: [] })

describe('the Markdown auto-save', () => {
  it('sends quick changes one at a time, each to the file the first was given', async () => {
    const onSavedFile = vi.fn()
    const { rerender } = render(view({ onSavedFile }))
    await waitFor(() => expect(saves).toHaveLength(1))
    rerender(view({ onSavedFile, condensed: condensed('Short.') }))
    rerender(view({ onSavedFile, condensed: condensed('Shorter.') }))
    expect(saves).toHaveLength(1)
    expect(saves[0].body.ownPath).toBeUndefined()

    await act(async () => saves[0].answer())
    await waitFor(() => expect(saves).toHaveLength(2))
    expect(saves[1].body).toMatchObject({ ownPath: FILE, ownMark: 'mark-1', content: expect.stringContaining('Short.') })
    await act(async () => saves[1].answer())
    await waitFor(() => expect(saves).toHaveLength(3))
    expect(saves[2].body).toMatchObject({ ownPath: FILE, ownMark: 'mark-1', content: expect.stringContaining('Shorter.') })
    expect(onSavedFile).toHaveBeenCalledWith(FILE, 'PC-Alpha rests.', 'mark-1')
  })

  it('goes on with the same file after a reload, and reports one that was still being saved', async () => {
    const onSavedFile = vi.fn()
    const { unmount } = render(view({ savedFile: FILE, onSavedFile }))
    await waitFor(() => expect(saves).toHaveLength(1))
    expect(saves[0].body.ownPath).toBe(FILE)
    unmount()
    await act(async () => saves[0].answer())
    expect(onSavedFile).toHaveBeenCalledWith(FILE, 'PC-Alpha rests.', 'mark-1')
  })
  it('sends the mark of the last save, and says nothing when there was nothing new', async () => {
    vi.mocked(toast.success).mockClear()
    render(view({ savedFile: FILE, savedFileMark: 'mark-0' }))
    await waitFor(() => expect(saves).toHaveLength(1))
    expect(saves[0].body).toMatchObject({ ownPath: FILE, ownMark: 'mark-0' })
    await act(async () => saves[0].answer({ keptOther: false, unchanged: true }))
    expect(toast.success).not.toHaveBeenCalled()
  })
})

it('holds its place on the page while an edit is open', () => {
  const release = vi.fn()
  const holdPage = vi.fn(() => release)
  render(view({ holdPage, onChronicleRestored: () => {} }))
  expect(holdPage).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /^Edit/ }))
  expect(holdPage).toHaveBeenCalledTimes(1)
  expect(release).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(release).toHaveBeenCalledTimes(1)
})

it('says in the old look too about how many lines seem to be missing', () => {
  render(view({ missingLines: 1 }))
  expect(screen.getByText(/^About 1 line seems to be missing/)).toBeTruthy()
})
