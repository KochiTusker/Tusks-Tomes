// @vitest-environment jsdom
// Dice whose chronicle was deleted can be removed. Nothing may offer that for
// a chronicle that is only out of reach.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { SessionsWithDice } from './SessionsWithDice'

const every = vi.hoisted(() => vi.fn())
vi.mock('@/features/library', () => ({
  CHRONICLE_LIBRARY_EVENT: 'sbts:chronicle-library-changed',
  listEveryChronicle: every,
  SavedChroniclesPanel: () => null,
  DeskLibrary: () => null,
}))
vi.mock('../hooks/useSessionRollsOn', () => ({ useSessionRollsOn: () => true }))
vi.mock('../hooks/useEvenings', () => {
  const evenings = [{ id: 'e-1', chronicleIds: ['c-1'], campaign: 'Harbour Run', startedAt: '2027-01-08T19:00:00Z', counted: 1, review: 0 }]
  return { useEvenings: () => evenings }
})
vi.mock('./AddDice', () => ({ AddDice: () => null }))
vi.mock('./DiceTab', () => ({ DiceTab: () => null }))

const remove = () => screen.queryByRole('button', { name: 'Remove these dice' })
const again = () => window.dispatchEvent(new CustomEvent('sbts:chronicle-library-changed'))
afterEach(cleanup)

describe('dice with no chronicle to be shown in', () => {
  it('offers to remove them only when every chronicle could be read and theirs is not there', async () => {
    every.mockResolvedValue([])
    render(<SessionsWithDice openAt={null} />)
    await waitFor(() => expect(remove()).not.toBeNull())

    // The campaign's drive goes away, then the list itself can't be asked for.
    every.mockResolvedValue(null)
    again()
    await waitFor(() => expect(remove()).toBeNull())
    every.mockResolvedValue([])
    again()
    await waitFor(() => expect(remove()).not.toBeNull())
    every.mockRejectedValue(new Error('no'))
    again()
    await waitFor(() => expect(remove()).toBeNull())
  })

  it('says nothing while their chronicle is there', async () => {
    every.mockResolvedValue([{ id: 'c-1' }])
    render(<SessionsWithDice openAt={null} />)
    await waitFor(() => expect(every).toHaveBeenCalled())
    expect(remove()).toBeNull()
  })
})
