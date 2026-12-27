// @vitest-environment jsdom
// Closing the questions is not answering them: it keeps what was typed and
// leaves the run waiting. Only "Skip all" skips.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DMQuestionsModal } from './DMQuestionsModal'

const handlers = { onSubmit: vi.fn(), onSkip: vi.fn(), onClose: vi.fn(), onDraft: vi.fn() }

beforeEach(() => {
  vi.clearAllMocks()
  render(
    <DMQuestionsModal
      open
      questions={[{ id: 'q1', question: 'Who holds the key?', context: '' }]}
      initialAnswers={{}}
      {...handlers}
    />,
  )
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'PC-Beta' } })
})
afterEach(cleanup)

it.each([
  ['Escape', () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })],
  ['the X', () => fireEvent.click(screen.getByRole('button', { name: /close/i }))],
])('%s keeps the answers and skips nothing', (_name, close) => {
  close()
  expect(handlers.onSkip).not.toHaveBeenCalled()
  expect(handlers.onClose).toHaveBeenCalledOnce()
  expect(Object.values(handlers.onDraft.mock.lastCall![0])).toEqual(['PC-Beta'])
})

it('hands over the answers each time a box is left, so a reload keeps them', () => {
  fireEvent.blur(screen.getByRole('textbox'))
  expect(Object.values(handlers.onDraft.mock.lastCall![0])).toEqual(['PC-Beta'])
})

it('Skip all still skips', () => {
  fireEvent.click(screen.getByRole('button', { name: 'Skip all' }))
  expect(handlers.onSkip).toHaveBeenCalledOnce()
  expect(handlers.onClose).not.toHaveBeenCalled()
})
