/** @vitest-environment jsdom */
// What Settings says about Tusk's Vault. "Vault not detected" must give advice
// that is true wherever Tomes runs: no sibling-folder layout, environment
// variable or .env file. The Desk look's card is a switch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VaultPairStatus } from '@/features/lore/lib/vault'

const { found, saveSettings, toast } = vi.hoisted(() => ({
  found: { now: null as unknown },
  saveSettings: vi.fn(),
  toast: { error: vi.fn() },
}))
vi.mock('@/features/lore/lib/vault', () => ({ getVaultPairStatus: async () => found.now }))
vi.mock('@/platform/lib/saveSettings', () => ({ saveSettings }))
vi.mock('sonner', () => ({ toast }))

const { VaultLinkAddOn, VaultPairCard } = await import('./VaultPairCard')
const { SETTINGS_CHANGED_EVENT } = await import('@/platform/lib/appEvents')

const NOWHERE = { paired: false, source: 'none', link: 'not-found' } as VaultPairStatus
const HERE = { paired: true, source: 'sibling', link: 'on', vaultRoot: '/vault', loreDir: '/vault/Lore', loreDirWritable: true } as VaultPairStatus

beforeEach(() => {
  found.now = NOWHERE
  saveSettings.mockReset().mockImplementation(async ({ vaultLink }: { vaultLink: boolean }) => {
    found.now = vaultLink ? HERE : { ...NOWHERE, link: 'off' }
    window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT))
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('VaultPairCard', () => {
  it('says what to do when no Vault is found, without install-layout advice', async () => {
    const { container } = render(<VaultPairCard />)
    await screen.findByText('Vault not detected.')
    const text = container.textContent ?? ''
    expect(text).toContain('Install Tusk')
    expect(text).toContain('press Re-detect')
    expect(text).not.toMatch(/sibling|TUSKS_VAULT_DIR|\.env|~\//)
    expect(screen.getByRole('link', { name: /How the two fit together/ })).toBeTruthy()
  })

  it('says when the link was switched off, and switches it on again', async () => {
    found.now = { ...NOWHERE, link: 'off' }
    render(<VaultPairCard />)
    await userEvent.click(await screen.findByRole('button', { name: 'Switch it on' }))
    expect(saveSettings).toHaveBeenCalledWith({ vaultLink: true })
    expect(await screen.findByText(/Vault detected/)).toBeTruthy()
  })
})

describe('VaultLinkAddOn', () => {
  const link = () => screen.findByRole<HTMLInputElement>('switch', { name: "Link with Tusk's Vault" })
  const settled = async () => waitFor(async () => expect((await link()).disabled).toBe(false))

  it('shows where chronicles go once it is on, and nothing but the switch when off', async () => {
    render(<VaultLinkAddOn />)
    await settled()
    expect((await link()).checked).toBe(false)
    expect(screen.queryByText(/Send to Vault/)).toBeNull()
    await userEvent.click(await link())
    expect(await screen.findByText('Vault found')).toBeTruthy()
    expect(screen.getByText('/vault/Lore')).toBeTruthy()
    await settled()
    await userEvent.click(await link())
    await settled()
    expect(saveSettings).toHaveBeenLastCalledWith({ vaultLink: false })
    expect(screen.queryByText('Vault found')).toBeNull()
  })

  it('switched on with no Vault here, says how to get one', async () => {
    found.now = { ...NOWHERE, link: 'on' }
    render(<VaultLinkAddOn />)
    expect(await screen.findByText('Vault not detected.')).toBeTruthy()
    expect(screen.getByRole('button', { name: "Re-detect Tusk's Vault" })).toBeTruthy()
  })

  it('goes back when it could not be saved', async () => {
    saveSettings.mockRejectedValue(new Error('disk full'))
    render(<VaultLinkAddOn />)
    await settled()
    await userEvent.click(await link())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('disk full')))
    expect((await link()).checked).toBe(false)
  })

  it('says so when it could not be checked, with a way to check again', async () => {
    found.now = Promise.reject(new Error('no answer'))
    render(<VaultLinkAddOn />)
    expect(await screen.findByText(/Couldn't check pair status: no answer/)).toBeTruthy()
    found.now = HERE
    await userEvent.click(screen.getByRole('button', { name: "Re-detect Tusk's Vault" }))
    await settled()
    expect((await link()).checked).toBe(true)
  })

  it('has no switch where the two share a folder', async () => {
    found.now = { ...NOWHERE, link: 'by-folder', notes: ['Nothing needs to be sent.'] }
    render(<VaultLinkAddOn />)
    expect(await screen.findByText('Nothing needs to be sent.')).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
  })
})
