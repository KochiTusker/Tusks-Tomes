/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ApiKeyMissingCard } from './ApiKeyMissingCard'
import { SWITCH_TAB_EVENT } from '@/platform/lib/appEvents'

afterEach(cleanup)

describe('ApiKeyMissingCard', () => {
  it('points at Settings, not at an .env file or a dev command', () => {
    const { container } = render(<ApiKeyMissingCard />)
    const text = container.textContent ?? ''
    expect(text).toContain('Settings')
    expect(text).not.toMatch(/\.env|npm run dev|PAID_GEMINI/)
  })

  it('opens the Settings tab', () => {
    const seen = vi.fn()
    window.addEventListener(SWITCH_TAB_EVENT, seen)
    render(<ApiKeyMissingCard />)
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(seen).toHaveBeenCalledTimes(1)
    window.removeEventListener(SWITCH_TAB_EVENT, seen)
  })
})
