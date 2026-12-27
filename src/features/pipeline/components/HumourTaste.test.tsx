/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EDGY_NOTE } from '@shared/contracts/humourTaste'

vi.mock('@shared/engine/platform/apiClient', () => ({ apiJson: vi.fn(async () => ({ humour: { level: '', ideas: [], notes: '' } })) }))
vi.mock('@/platform/lib/saveSettings', () => ({ saveSettings: vi.fn(async () => undefined) }))

import { HumourTasteCard } from './HumourTaste'

afterEach(cleanup)

it('says what to expect beside Dark and Filthy, and nothing beside the milder ones', async () => {
  render(<HumourTasteCard />)
  for (const [level, shown] of [['Cheeky', false], ['Dark', true], ['Family-friendly', false], ['Filthy', true]] as const) {
    fireEvent.click(await screen.findByLabelText(level))
    expect(screen.queryByText(EDGY_NOTE) !== null, level).toBe(shown)
  }
})
