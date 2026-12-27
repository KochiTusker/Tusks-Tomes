// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { DEFAULT_OUTPUT_SELECTION } from '@shared/engine/pipeline/types'
import type { ReadingPrice } from '@shared/wrapped/readingYes'
import { WrappedChoice } from './WrappedChoice'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const with_ = (settings: object) => vi.stubGlobal('fetch', vi.fn(async () => Response.json(settings)))
const box = { name: 'Read it for Campaign Wrapped' }

it('leaves one session out, and takes it back in', async () => {
  with_({ campaignWrapped: true, wrappedReads: true })
  const onChange = vi.fn()
  const { rerender } = render(<WrappedChoice value={DEFAULT_OUTPUT_SELECTION} onChange={onChange} usd={0.04} />)
  fireEvent.click(await screen.findByRole('checkbox', box))
  const left = { ...DEFAULT_OUTPUT_SELECTION, skipWrapped: true }
  expect(onChange).toHaveBeenCalledWith(left)
  expect(screen.getByText(/for about \$0\.04.*Untick it, and no AI reads this one for Wrapped/)).toBeTruthy()
  rerender(<WrappedChoice value={left as typeof DEFAULT_OUTPUT_SELECTION} onChange={onChange} />)
  fireEvent.click(screen.getByRole('checkbox', box))
  expect(onChange).toHaveBeenLastCalledWith(DEFAULT_OUTPUT_SELECTION)
})

it.each([{ campaignWrapped: true, wrappedReads: null }, { campaignWrapped: false, wrappedReads: true }])('is not there with %j', async (settings) => {
  with_(settings)
  const { container } = render(<WrappedChoice value={DEFAULT_OUTPUT_SELECTION} onChange={() => {}} />)
  await new Promise((r) => setTimeout(r, 20))
  expect(container.innerHTML).toBe('')
})

it('says that nothing is read while the AI charges and the yes was not for that', async () => {
  with_({ campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['gemini'] })
  const choice = (...paidBy: ReadingPrice['paidBy']) => <WrappedChoice value={DEFAULT_OUTPUT_SELECTION} onChange={() => {}} price={{ paidBy, usd: 0 }} />
  const { rerender } = render(choice('openrouter'))
  await screen.findByText(/doesn't read this session: your AI now costs more/)
  expect(screen.queryByRole('checkbox', box)).toBeNull()
  rerender(choice('gemini'))
  expect(screen.getByRole('checkbox', box)).toBeTruthy()
})
