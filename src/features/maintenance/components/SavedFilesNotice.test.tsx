/** @vitest-environment jsdom */
// The notice speaks only when the server names a saved file it could not use.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { emitSettingsChanged, SETTINGS_REPLACED_EVENT } from '@/platform/lib/appEvents'
import { SavedFilesNotice } from './SavedFilesNotice'
import type { SavedFileNotice } from '../../../../shared/contracts/savedFileProblem'

function answer(...problems: SavedFileNotice[]) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ problems }), { status: 200 }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SavedFilesNotice', () => {
  it('shows nothing when every file was read', async () => {
    const fetch = answer()
    const { container } = render(<SavedFilesNotice screen="refinement" />)
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(container.innerHTML).toBe('')
  })

  it('says a damaged settings file is kept and that no spending limit is in force', async () => {
    answer({ id: 'settings', problem: 'damaged' })
    render(<SavedFilesNotice screen="refinement" />)
    const text = (await screen.findByRole('alert')).textContent
    expect(text).toContain('the file is damaged')
    expect(text).toContain('no spending limit')
    expect(text).toContain('settings.json.damaged')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says what is read while the notes folder, or what was left out of it, is not known', async () => {
    answer({ id: 'inputFolder', problem: 'damaged' }, { id: 'folderChoices', problem: 'damaged' })
    render(<SavedFilesNotice screen="refinement" />)
    await screen.findAllByRole('alert')
    expect(document.body.textContent).toContain('The folders you left out stay left out.')
    expect(document.body.textContent).toContain('No folder of your notes is read until you say which ones again')
  })

  it('goes once a setting has been saved over it', async () => {
    answer({ id: 'settings', problem: 'damaged' })
    render(<SavedFilesNotice screen="refinement" />)
    await screen.findByRole('alert')
    answer()
    emitSettingsChanged()
    await vi.waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('says a file that will not open has not been touched, and offers no reset', async () => {
    answer({ id: 'routing', problem: 'unreadable' })
    render(<SavedFilesNotice screen="refinement" />)
    expect((await screen.findByRole('alert')).textContent).toContain('Your file has not been touched')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers to keep a damaged speaker list aside and start fresh', async () => {
    const fetch = answer({ id: 'speakers', problem: 'damaged' })
    const asked = vi.fn(() => false)
    vi.stubGlobal('confirm', asked)
    render(<SavedFilesNotice screen="refinement" />)
    const button = await screen.findByRole('button', { name: 'Keep the old file and start fresh' })
    fireEvent.click(button)
    expect(asked).toHaveBeenCalled()
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/reset'))).toBe(false)
    vi.stubGlobal('confirm', () => true)
    fireEvent.click(button)
    await vi.waitFor(() => expect(fetch.mock.calls.some(([url]) => url === '/api/saved-files/speakers/reset')).toBe(true))
  })

  it('looks again on the next screen and on coming back to the window, and has the settings cards read again', async () => {
    const replaced = vi.fn()
    window.addEventListener(SETTINGS_REPLACED_EVENT, replaced)
    const first = answer()
    const view = render(<SavedFilesNotice screen="refinement" />)
    await vi.waitFor(() => expect(first).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r))
    answer({ id: 'settings', problem: 'damaged' })
    view.rerender(<SavedFilesNotice screen="settings" />)
    await screen.findByRole('alert')
    expect(replaced).toHaveBeenCalledTimes(1)
    fireEvent(window, new Event('focus'))
    await new Promise((r) => setTimeout(r))
    expect(replaced).toHaveBeenCalledTimes(1)
    window.removeEventListener(SETTINGS_REPLACED_EVENT, replaced)
  })
})
