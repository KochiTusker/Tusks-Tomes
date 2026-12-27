/** @vitest-environment jsdom */
// Going through quotes, faster than they are saved, and when saving fails.
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ExtrasChange } from '../lib/removing'
import type { ExtrasOutput, Quote } from '@shared/engine/pipeline/types'
import { toast } from 'sonner'
import { useSaveLater } from '../hooks/useSaveLater'
import { Choosing, type Now } from './Choosing'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => Response.json({}))))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const quotes = (n: number): Quote[] => Array.from({ length: n }, (_, i) => ({ speaker: 'PC-Alpha', line: `Line ${i + 1}.` }))
let answers: ((saved: boolean) => void)[]
let kept: ExtrasOutput
let batches: number
let elsewhere: (change: ExtrasChange) => void
function Page({ start, source }: { start: ExtrasOutput; source?: string }) {
  const [extras, setExtras] = useState(start)
  const [now, setNow] = useState<Now>('all')
  kept = extras
  elsewhere = (change) => act(() => setExtras(change))
  const save = (change: ExtrasChange) =>
    new Promise<boolean>((done) => {
      batches += 1
      answers.push((saved) => {
        if (saved) setExtras(change)
        done(saved)
      })
    })
  const saving = useSaveLater({ kept: extras, save })!
  return <Choosing extras={extras} saving={saving} source={source} now={now} onNow={setNow} />
}
const show = (start: ExtrasOutput, source?: string) => {
  answers = []
  batches = 0
  render(<Page start={start} source={source} />)
}
const key = (k: string, on: Element | Document = document) => fireEvent.keyDown(on, { key: k })
const answer = (saved: boolean) => act(async () => answers.shift()!(saved))
const marks = () => kept.quotes.map((q) => q.choice?.[0] ?? '-').join('')
const at = (n: number, of: number) => screen.getByRole('heading', { name: `Quote ${n} of ${of}` })

it('goes on at once while a save runs, and saves what came meanwhile in one go', async () => {
  show({ quotes: quotes(6), jests: [], gore: [] })
  for (const k of ['s', 'a', 'd', 'a', 'z']) key(k)
  at(4, 6)
  expect(marks()).toBe('------')
  await answer(true)
  expect(marks()).toBe('f-----')
  at(4, 6)
  await answer(true)
  expect(marks()).toBe('fol---')
  expect(batches).toBe(2)
})

it('keeps what could not be saved, says so, and saves it with the next try', async () => {
  show({ quotes: quotes(3), jests: [], gore: [] })
  key('s')
  await answer(false)
  at(2, 3)
  fireEvent.click(screen.getByRole('button', { name: 'Stop here' }))
  expect(screen.getByText(/not saved yet/)).toBeTruthy()
  key('a')
  await answer(true)
  expect(marks()).toBe('fo-')
})

it('asks only about the quotes that were found since', async () => {
  const [one, two, three] = quotes(3)
  show({ quotes: [{ ...one, choice: 'like' }, two, { ...three, choice: 'out' }], jests: [], gore: [], chosen: true })
  at(2, 3)
  key('d')
  await answer(true)
  await answer(true)
  expect(marks()).toBe('llo')
  expect(screen.getByRole('heading', { name: 'Your files from now on' })).toBeTruthy()
})

it('takes no letter that is typed into a box, held down, or part of a shortcut', () => {
  show({ quotes: quotes(3), jests: [], gore: [] })
  const box = document.body.appendChild(document.createElement('input'))
  key('a', box)
  box.remove()
  fireEvent.keyDown(document, { key: 'd', repeat: true })
  fireEvent.keyDown(document, { key: 's', ctrlKey: true })
  at(1, 3)
})

it('leaves an unchanged quote alone, and stays on the lines when they are not saved', async () => {
  show({ quotes: quotes(2), jests: [], gore: [] }, '[PC-Alpha] Line 1.\n[PC-Beta] Ha.\n[PC-Alpha] Line 2.')
  key('e')
  fireEvent.click(screen.getByRole('button', { name: 'Save these lines' }))
  at(1, 2)
  expect(answers).toHaveLength(0)
  key('e')
  fireEvent.click(screen.getByRole('checkbox', { name: 'PC-Beta: "Ha."' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save these lines' }))
  await answer(false)
  expect(screen.getByRole('form', { name: 'Change the lines' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Save these lines' }))
  await answer(true)
  at(1, 2)
  expect(kept.quotes[0].exchange).toHaveLength(2)
  key('e')
  fireEvent.click(screen.getByRole('button', { name: 'Put it back as it was' }))
  await answer(true)
  expect(kept.quotes[0]).toEqual(quotes(1)[0])
})

it('stays with the same quote when another is found before it', async () => {
  show({ quotes: quotes(3), jests: [], gore: [] }, '[PC-Alpha] Line 1.\n[PC-Alpha] Line 2.\n[PC-Beta] Ha.\n[PC-Alpha] Line 3.')
  key('s')
  await answer(true)
  const first = { speaker: 'PC-Beta', line: 'Before.' }
  key('e')
  elsewhere((e) => ({ ...e, quotes: [first, ...e.quotes] }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'PC-Beta: "Ha."' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save these lines' }))
  await answer(true)
  at(3, 4)
  expect(kept.quotes.map((q) => q.exchange?.length ?? 1)).toEqual([1, 1, 2, 1])
  // The changed lines first, then the choice.
  key('z')
  at(3, 4)
  await answer(true)
  expect(kept.quotes.map((q) => q.exchange?.length ?? 1)).toEqual([1, 1, 1, 1])
  key('z')
  await answer(true)
  expect(marks()).toBe('----')
  at(2, 4)
})

it('takes back only what finishing early did, on a session gone through before', async () => {
  const [one, two, three] = quotes(3)
  show({ quotes: [{ ...one, choice: 'like' }, two, three], jests: [], gore: [], chosen: true })
  fireEvent.click(screen.getByRole('button', { name: 'Stop here' }))
  fireEvent.click(screen.getByRole('button', { name: 'Finish now and leave out the other 2' }))
  await answer(true)
  expect(marks()).toBe('loo')
  // The keyboard goes on from what is there now.
  expect(document.activeElement?.textContent).toBe('Go through them again')
  const { action } = vi.mocked(toast.success).mock.lastCall![1] as unknown as { action: { onClick: () => void } }
  act(() => action.onClick())
  await answer(true)
  expect(marks()).toBe('l--')
  expect(kept.chosen).toBe(true)
})

it('can be finished when the last open quote was removed', async () => {
  show({ quotes: quotes(3), jests: [], gore: [] })
  key('s')
  key('d')
  await answer(true)
  await answer(true)
  key('Escape')
  fireEvent.click(screen.getByRole('button', { name: 'Carry on another time' }))
  elsewhere((e) => ({ ...e, quotes: e.quotes.slice(0, 2) }))
  fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
  await answer(true)
  expect(kept.chosen).toBe(true)
})

it('joins the next quote of one encounter without the lines between, and undoes and splits it, all before it is saved', async () => {
  const start = { quotes: quotes(3), jests: [], gore: [] }
  show(start, `[PC-Alpha] Line 1.\n[PC-Beta] Pass the crisps.\n[PC-Alpha] Line 2.\n[PC-Beta] ${'word '.repeat(250)}\n[PC-Alpha] Line 3.`)
  key('j')
  at(1, 2)
  const card = () => screen.getByRole('group').textContent
  expect(card()).toMatch(/Line 1\.[^]*…[^]*Line 2\./)
  expect(card()).not.toContain('crisps')
  // The one after is another evening's worth of talk away.
  expect(screen.queryByRole('button', { name: 'Join' })).toBeNull()
  key('j')
  at(1, 2)
  key('z')
  at(1, 3)
  fireEvent.click(screen.getByRole('button', { name: 'Join' }))
  fireEvent.click(screen.getByRole('button', { name: 'Joined by you. Split again' }))
  at(1, 3)
  key('z')
  at(1, 2)
  key('s')
  at(2, 2)
  key('d')
  while (answers.length) await answer(true)
  expect(marks()).toBe('fl')
  expect(kept.quotes[0].exchange).toHaveLength(2)
  expect(kept.chosen).toBe(true)
})

it('joins one that is decided again, and stays with it', async () => {
  const [one, two] = quotes(2)
  show({ quotes: [{ ...one, choice: 'out' }, { ...two, choice: 'favourite' }], jests: [], gore: [], chosen: true }, '[PC-Alpha] Line 1.\n[PC-Beta] Ha.\n[PC-Alpha] Line 2.')
  key('Escape')
  fireEvent.click(screen.getByText('Left out (1)'))
  fireEvent.click(screen.getByRole('button', { name: /^Change: PC-Alpha: "Line 1/ }))
  key('j')
  at(1, 1)
  while (answers.length) await answer(true)
  at(1, 1)
  expect(marks()).toBe('f')
  key('z')
  at(1, 2)
  while (answers.length) await answer(true)
  expect(marks()).toBe('of')
})
