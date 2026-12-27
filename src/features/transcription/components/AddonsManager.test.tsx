/** @vitest-environment jsdom */
// The restart notice after an add-on is switched must make sense wherever
// Tomes runs, including in a container, where "restart" means the container.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/features/help', () => ({ openHelpDoc: vi.fn() }))
const listed = { removable: undefined as boolean | undefined }
vi.mock('@/platform/contexts/AddonContext', () => ({
  useAddons: () => ({
    addons: [
      {
        removable: listed.removable,
        name: 'audio-addon',
        displayName: 'Audio Transcription',
        description: 'Whisper.',
        wip: false,
        enabled: true,
        configEnabled: true,
        loaded: true,
      },
    ],
    loading: false,
    refresh: async () => undefined,
    setEnabled: async () => undefined,
  }),
}))

const { AddonsManager } = await import('./AddonsManager')

afterEach(() => {
  cleanup()
  listed.removable = undefined
})

describe('AddonsManager', () => {
  it('tells a container user what restarting means', async () => {
    render(<AddonsManager />)
    fireEvent.click(screen.getByRole('switch'))
    expect(await screen.findByText(/in Docker, restart the container/)).toBeTruthy()
  })

  it('offers Uninstall where the add-on can be removed', () => {
    listed.removable = true
    render(<AddonsManager />)
    expect(screen.getByRole('button', { name: /Uninstall/ })).toBeTruthy()
  })

  it('says Uninstall is not available where the add-on is built in', () => {
    listed.removable = false
    render(<AddonsManager />)
    expect(screen.queryByRole('button', { name: /Uninstall/ })).toBeNull()
    expect(screen.getByText(/isn't available here: Whisper is built into this install, as it is in the Docker version/)).toBeTruthy()
  })
})
