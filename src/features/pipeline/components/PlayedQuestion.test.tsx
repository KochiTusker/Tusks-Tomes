// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Played } from '@shared/contracts/playedSession'
import { PlayedQuestion } from './PlayedQuestion'

let answer: Played | undefined

function Asked({ from }: { from?: Played }) {
  const [played, setPlayed] = useState(from)
  answer = played
  return <PlayedQuestion played={played} onChange={setPlayed} />
}

const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
const chosen = () => screen.getAllByRole<HTMLInputElement>('radio').filter((r) => r.checked).map((r) => r.parentElement!.textContent)
const dayBox = () => screen.queryByLabelText<HTMLInputElement>('The day it was played')

beforeEach(() => {
  // Just after midnight on the 1st, so yesterday is in another month.
  vi.useFakeTimers({ now: new Date(2026, 11, 1, 0, 30), toFake: ['Date'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('has no answer until one is given', () => {
  render(<Asked />)
  expect(chosen()).toEqual([])
  expect(answer).toBeUndefined()
})

it('takes today or yesterday in one press', () => {
  render(<Asked />)
  pick('Today')
  expect(answer).toEqual({ playedOn: '2026-12-01' })
  pick('Yesterday')
  expect(answer).toEqual({ playedOn: '2026-11-30' })
})

it('takes another day, which is no day until it is picked', () => {
  render(<Asked />)
  pick('Today')
  pick('Another day')
  expect(answer?.playedOn).toBeUndefined()
  fireEvent.change(dayBox()!, { target: { value: '2026-11-13' } })
  expect(answer).toEqual({ playedOn: '2026-11-13' })
  // Yesterday, picked in the calendar, does not take the box away.
  fireEvent.change(dayBox()!, { target: { value: '2026-11-30' } })
  expect(chosen()).toEqual(['Another day'])
})

it('starts afresh when another transcript takes the place of this one', () => {
  const { rerender } = render(<PlayedQuestion played={undefined} onChange={() => {}} />)
  pick('Another day')
  rerender(<PlayedQuestion played={{}} onChange={() => {}} />)
  expect(chosen()).toEqual(['Another day'])
  rerender(<PlayedQuestion played={undefined} onChange={() => {}} />)
  expect(chosen()).toEqual([])
})

it('takes the day it is when pressed, on a page left open past midnight', () => {
  vi.setSystemTime(new Date(2026, 11, 1, 23, 50))
  render(<Asked />)
  vi.setSystemTime(new Date(2026, 11, 2, 0, 10))
  pick('Yesterday')
  expect(answer).toEqual({ playedOn: '2026-12-01' })
})

it('comes filled in from the recording, and changing the day keeps the rest', () => {
  render(<Asked from={{ playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 235 }} />)
  expect(chosen()).toEqual(['Another day'])
  expect(dayBox()!.value).toBe('2026-11-13')
  expect(screen.getByText(/The recording began at 19:05/)).toBeTruthy()
  pick('Yesterday')
  expect(answer).toEqual({ playedOn: '2026-11-30', playedFrom: '19:05', playedMinutes: 235 })
})
