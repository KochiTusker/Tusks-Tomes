// Entries removed one after another, each from what is saved by then.
import { expect, it, vi } from 'vitest'
import type { ExtrasOutput } from '@shared/engine/pipeline/types'
import { changeSavedExtras, removing } from './removing'

const lib = vi.hoisted(() => ({ getChronicle: vi.fn(), updateChronicle: vi.fn() }))
vi.mock('./chronicleLibrary', () => lib)
const said = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: said }))

it('keeps both of two pressed quickly, and says nothing is back when it was already', async () => {
  let saved: ExtrasOutput = { quotes: [], jests: ['A hat.', 'A goose.', 'A mill.'], gore: [] }
  const slow = () => new Promise((done) => setTimeout(done, 5))
  lib.getChronicle.mockImplementation(async () => (await slow(), { id: 'a', extras: saved }))
  lib.updateChronicle.mockImplementation(async (_: string, { extras }: { extras: ExtrasOutput }) => (await slow(), (saved = extras), { id: 'a', extras }))
  const page = () => removing(saved, async (change) => !!(await changeSavedExtras('a', change)))!
  const { remove } = page()
  remove('jests', 0)
  remove('jests', 1)
  await vi.waitFor(() => expect(saved.jests).toEqual(['A mill.']))
  expect(saved.removed?.map((r) => [r.entry, r.at])).toEqual([['A hat.', 0], ['A goose.', 1]])
  const { back } = page()
  back(1)
  back(1)
  await vi.waitFor(() => expect(lib.getChronicle).toHaveBeenCalledTimes(4))
  await slow()
  expect(saved.jests).toEqual(['A goose.', 'A mill.'])
  expect(said.success.mock.calls.filter(([text]) => text === 'It is back.')).toHaveLength(1)
})
