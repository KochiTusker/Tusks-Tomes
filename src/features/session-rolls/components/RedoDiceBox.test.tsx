// @vitest-environment jsdom
//
// Reforge's "Dice and damage" box, for a chronicle with dice and without.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const { redoDice, tableReaders } = vi.hoisted(() => ({
  redoDice: vi.fn(async (_args: unknown) => {}),
  tableReaders: vi.fn(async () => [{ key: 'small', label: 'small', route: {} }, { key: 'big', label: 'big', route: {} }]),
}))
vi.mock('../lib/redoDice', () => ({ redoDice }))
vi.mock('../lib/readTable', () => ({ tableReaders }))

import { useRedoDice } from '../hooks/useRedoDice'
import { RedoDiceBox } from './RedoDiceBox'

function Box({ on = true, id = 'c-one' }) {
  const dice = useRedoDice(on, id)
  if (!dice) return <p>nothing</p>
  return (
    <>
      <RedoDiceBox dice={dice} disabled={false} />
      <button onClick={() => void dice.run(new AbortController().signal, () => {})}>run</button>
    </>
  )
}

const savedDice = (times: string) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ evenings: [{ id: 'e1', chronicleIds: ['c-one'], times }] }), { headers: { 'Content-Type': 'application/json' } })))
const box = () => screen.findByRole<HTMLInputElement>('checkbox', { name: 'Dice and damage' })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('RedoDiceBox', () => {
  it('reads the dice of this chronicle by the AI chosen for them', async () => {
    savedDice('order')
    render(<Box />)
    fireEvent.click(await box())
    fireEvent.change(screen.getByLabelText(/Read by/), { target: { value: 'big' } })
    fireEvent.click(screen.getByText('run'))
    expect(redoDice).toHaveBeenCalledWith(expect.objectContaining({ eveningIds: ['e1'], chronicleId: 'c-one', reader: expect.objectContaining({ key: 'big' }) }))
  })

  it('is not there without dice, and asks for nothing while the feature is off', async () => {
    savedDice('order')
    const { rerender } = render(<Box on={false} />)
    expect(fetch).not.toHaveBeenCalled()
    rerender(<Box id="c-other" />)
    await waitFor(() => expect(tableReaders).toHaveBeenCalled())
    expect(screen.getByText('nothing')).toBeTruthy()
  })

  it('says why it cannot, when the evening was read with a file Tomes does not keep, or no AI is there', async () => {
    savedDice('file')
    render(<Box />)
    expect((await box()).disabled).toBe(true)
    expect(document.querySelector('[data-redo-dice]')!.textContent).toMatch(/caption file you added/)
    cleanup()
    savedDice('order')
    tableReaders.mockResolvedValueOnce([])
    render(<Box />)
    expect((await box()).disabled).toBe(true)
    expect(document.querySelector('[data-redo-dice]')!.textContent).toMatch(/No AI is connected/)
  })
})
