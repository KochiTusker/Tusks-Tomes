/** @vitest-environment jsdom */
// A chronicle just finished, in the Desk look: everything that can be done
// with it, and what the page says while it happens.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { runChronicleRestore, type FallbackRecord, type RefusalRecord } from '@/features/pipeline'
import type { ExtrasOutput } from '@shared/engine/pipeline/types'
import { refreshProviders } from '@/features/providers'
import { ChronicleView } from './ChronicleView'

vi.hoisted(() => localStorage.setItem('look', 'desk'))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), message: vi.fn(), loading: vi.fn(), dismiss: vi.fn() } }))
vi.mock('@/features/pipeline', async (original) => ({
  ...(await original<typeof import('@/features/pipeline')>()),
  runChronicleRestore: vi.fn(),
}))

let answers: Record<string, object>
beforeEach(() => {
  answers = { '/api/chronicle-library': { chronicles: [] } }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(answers[String(url)] ?? {})))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

type Props = ComponentProps<typeof ChronicleView>
const view = (over: Partial<Props> = {}) =>
  render(
    <ChronicleView
      campaign="Campaign-Alpha"
      sessionNumber={3}
      chronicle="PC-Alpha rests."
      extras={null}
      condensed={null}
      onReset={() => {}}
      onChronicleRestored={() => {}}
      {...over}
    />,
  )
const button = (name: string | RegExp, inside: HTMLElement = document.body) => within(inside).getByRole('button', { name })
const press = (name: string | RegExp, inside?: HTMLElement) => fireEvent.click(button(name, inside))
const refused = (over: Partial<RefusalRecord> = {}) =>
  ({ id: 'r1', phase: 'phase3_chronicle', chunkIndex: 0, totalChunks: 1, sourceSpan: 'one', refusedText: 'No.', marker: '', repaired: false, ...over }) as RefusalRecord

it('sends a part the AI would not collect from to the page that writes it again', () => {
  const asked = vi.fn()
  window.addEventListener('sbts:switch-tab', (e) => asked((e as CustomEvent).detail), { once: true })
  view({ extras: { quotes: [], jests: [], gore: [], declined: [{ part: 1, of: 2, opening: 'The gate opens.' }] } })
  expect(screen.getByText(/Quotes and moments are missing from this part of the session/)).toBeTruthy()
  press('Try another model')
  expect(asked).toHaveBeenCalledWith({ tab: 'library', job: 'rewrite' })
})

it('says which last look over the quotes the AI did not do, and nothing when it did both', () => {
  const lists = { quotes: [], jests: ['The mule won.'], gore: [] }
  const { unmount } = view({ extras: { ...lists, unchecked: { sort: ['quotes', 'jests'], laughs: ['quotes', 'jests'] } } })
  expect(screen.getByText('Your quotes and moments missed a last check')).toBeTruthy()
  expect(screen.getByText(/last sort of the quotes and jests, .*repeats and weaker ones too/)).toBeTruthy()
  expect(screen.getByText(/a joke may be missing/)).toBeTruthy()
  expect(button('Try another model')).toBeTruthy()
  unmount()
  view({ extras: lists })
  expect(screen.queryByText('Please check')).toBeNull()
})

it('offers only what the session does not have yet, and does each', () => {
  const asked = { onCondense: vi.fn(), onQuickRecap: vi.fn(), onGenerateExtras: vi.fn() }
  view(asked)
  press('Write a short version')
  press('Write a quick recap')
  press('Collect quotes and moments')
  for (const go of Object.values(asked)) expect(go).toHaveBeenCalledOnce()
  cleanup()
  view({ ...asked, condensed: { narrative: 'Short.', bulletPoints: [], quickRecap: { narrative: 'Rest.', bulletPoints: [] } }, extras: { quotes: [], jests: [], gore: [] } })
  expect(screen.queryByText('Add to it')).toBeNull()
  press('More')
  press(/Write the short version again/)
  expect(asked.onCondense).toHaveBeenCalledTimes(2)
})

it('says what is missing or was replaced, and opens each to put right', async () => {
  view({
    refusals: [refused(), refused({ id: 'r2', repaired: true })],
    onRepairRefusal: async () => ({ ok: true }),
    fallbacks: [{ phase: 'phase3_chronicle', chunkIndex: 0, replacementText: 'PC-Alpha rests.', transcriptExcerpt: '(DM) Hello.' } as unknown as FallbackRecord],
    onApplyFallbackEdit: () => ({ ok: true }),
  })
  expect(screen.getByText(/didn't finish 1 part of this session/)).toBeTruthy()
  expect(screen.getByText(/of the chronicle$/)).toBeTruthy()
  expect(screen.getByText('Your chronicle is written, but part of it is missing')).toBeTruthy()
  expect(screen.queryByText('Your chronicle is ready')).toBeNull()
  press('Repair what is missing')
  expect(await screen.findByRole('dialog')).toBeTruthy()
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  press('Check it')
  expect(await screen.findByRole('dialog')).toBeTruthy()
})

it('says that a restore is running, then lets the user choose', async () => {
  let done = (_: string) => {}
  vi.mocked(runChronicleRestore).mockReturnValue(new Promise((resolve) => (done = resolve)))
  const onChronicleRestored = vi.fn()
  view({ restoreEligible: true, groundedTranscript: '(DM) Hello.', onChronicleRestored })
  press('More')
  press(/Restore what was toned down/)
  expect(await screen.findByText(/Gemini Pro is checking the whole chronicle/)).toBeTruthy()
  done('PC-Alpha rests, bruised.')
  fireEvent.click(await screen.findByRole('button', { name: 'Use this one' }))
  expect(onChronicleRestored).toHaveBeenCalledWith('PC-Alpha rests, bruised.', null)
  expect(screen.queryByText(/Gemini Pro is checking/)).toBeNull()
})

it('says who charges for a restore before it starts', async () => {
  const connect = async (keys: object) => {
    answers['/api/provider-keys'] = keys
    await refreshProviders()
    view({ restoreEligible: true, groundedTranscript: '(DM) Hello.' })
    press('More')
    const said = button(/Restore what was toned down/).textContent
    cleanup()
    return said
  }
  expect(await connect({ gemini: 'a key' })).toMatch(/Gemini Pro checks .*Google charges your paid key for it, more than/)
  expect(await connect({ geminiFallback: 'a key' })).toMatch(/Gemini Pro checks .*No extra bill\./)
  expect(await connect({ openrouter: 'a key' })).toMatch(/DeepSeek V4 Pro checks .*OpenRouter charges your API key for it, more than/)
  await connect({})
})

it('names who charges beside the choice of AI for a repair, and starts on the plan', async () => {
  answers['/api/providers'] = { configured: ['gemini', 'claudeCode', 'codex'], signedIn: ['codex'] }
  view({ refusals: [refused({ refusedBy: 'claudeCode' })], onRepairRefusal: async () => ({ ok: true }) })
  press('Repair what is missing')
  const pick = (await screen.findByLabelText('Write them with')) as HTMLSelectElement
  await waitFor(() => expect(pick.value).toBe('codex'))
  expect(screen.getByText('No extra bill.')).toBeTruthy()
  fireEvent.change(pick, { target: { value: 'gemini-paid' } })
  expect(screen.getByText('Google charges your paid key for it.')).toBeTruthy()
})

it('offers no other name by itself, and changes it under More', async () => {
  const onRefile = vi.fn()
  view({ pageIdentity: { campaign: 'Campaign-Beta', sessionNumber: 4 }, onRefile })
  expect(screen.queryByText(/Campaign-Beta|Session 4/)).toBeNull()
  press('More')
  press(/^Change its name/)
  fireEvent.change(screen.getByLabelText('Its session number'), { target: { value: '12' } })
  press('Cancel')
  expect(onRefile).not.toHaveBeenCalled()
  press('More')
  press(/^Change its name/)
  expect((screen.getByLabelText('Its session number') as HTMLInputElement).value).toBe('3')
  fireEvent.change(screen.getByLabelText('Its session number'), { target: { value: '12' } })
  press('Save the name')
  await waitFor(() => expect(onRefile).toHaveBeenCalledExactlyOnceWith({ campaign: 'Campaign-Alpha', sessionNumber: 12 }))
  expect(screen.queryByLabelText('Its session number')).toBeNull()
})

it('asks before it takes the name another session has', async () => {
  answers['/api/chronicle-library'] = { chronicles: [{ id: 'other', campaign: 'Campaign-Alpha', sessionNumber: 12 }] }
  const onRefile = vi.fn()
  view({ onRefile })
  press('More')
  press(/^Change its name/)
  const number = screen.getByLabelText('Its session number')
  fireEvent.change(number, { target: { value: '12' } })
  press('Save the name')
  expect((await screen.findByRole('alert')).textContent).toContain('Campaign-Alpha already has a session 12.')
  expect(onRefile).not.toHaveBeenCalled()
  fireEvent.change(number, { target: { value: '13' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.change(number, { target: { value: '12' } })
  press('Save the name')
  fireEvent.click(await screen.findByRole('button', { name: 'Save it and keep both' }))
  expect(onRefile).toHaveBeenCalledExactlyOnceWith({ campaign: 'Campaign-Alpha', sessionNumber: 12 })
})

it('says when it has no campaign name, and takes one', async () => {
  const onRefile = vi.fn()
  view({ campaign: '', onRefile })
  press('Give it a name')
  expect((button('Save the name') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Its campaign'), { target: { value: 'Campaign-Alpha' } })
  press('Save the name')
  await waitFor(() => expect(onRefile).toHaveBeenCalledExactlyOnceWith({ campaign: 'Campaign-Alpha', sessionNumber: 3 }))
})

it('keeps an open edit while another part is read, and asks before going on without it', async () => {
  const onReset = vi.fn()
  const onChronicleRestored = vi.fn()
  view({ onReset, onChronicleRestored, groundedTranscript: '(DM) Hello.' })
  press('Edit')
  fireEvent.change(screen.getByLabelText('Chronicle text'), { target: { value: 'PC-Alpha sleeps.' } })
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Transcript' }), { button: 0 })
  fireEvent.click(screen.getByRole('tab', { name: 'Transcript' }))
  expect(screen.queryByLabelText('Chronicle text')).toBeNull()
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Chronicle' }), { button: 0 })
  fireEvent.click(screen.getByRole('tab', { name: 'Chronicle' }))
  expect((screen.getByLabelText('Chronicle text') as HTMLTextAreaElement).value).toBe('PC-Alpha sleeps.')

  press('Add the next session')
  expect((await screen.findByRole('dialog')).textContent).toContain('Your edit of this chronicle is still open')
  press('Keep it')
  expect(onReset).not.toHaveBeenCalled()
  press('Save')
  expect(onChronicleRestored).toHaveBeenCalledWith('PC-Alpha sleeps.', null)
  press('Add the next session')
  expect(onReset).toHaveBeenCalledOnce()
})

it('holds back what would take the page from an open edit, and lets the next session in while a short version is written', () => {
  view({ onGenerateExtras: () => {}, onApplyChronicleEdit: () => ({ ok: true }) } as Partial<Props>)
  const collect = () => button('Collect quotes and moments') as HTMLButtonElement
  expect(collect().disabled).toBe(false)
  press('Edit')
  expect(collect().disabled).toBe(true)
  cleanup()
  view({ condensing: 'condensed' } as Partial<Props>)
  expect((button('Add the next session') as HTMLButtonElement).disabled).toBe(false)
})

it("shows and copies the characters' names alone, and edits the run's own text", async () => {
  const copied = vi.fn(async () => {})
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText: copied } }))
  view({ chronicle: 'PC-Alpha (Player 1) rests.', groundedTranscript: '[PC-Alpha (Player 1)] I rest.' })
  expect(screen.getByText('PC-Alpha rests.')).toBeTruthy()
  press('Copy')
  await waitFor(() => expect(copied).toHaveBeenLastCalledWith('PC-Alpha rests.'))
  press('Edit')
  expect(screen.getByDisplayValue('PC-Alpha (Player 1) rests.')).toBeTruthy()
})

it('asks before clearing one the library does not hold', async () => {
  const onReset = vi.fn()
  view({ chronicle: '', extras: { quotes: [], jests: [], gore: [] }, unsaved: true, onReset })
  expect(screen.getByText('Finished, but not in your Library')).toBeTruthy()
  press('Add the next session')
  press('Go on without it', await screen.findByRole('dialog'))
  expect(onReset).toHaveBeenCalledOnce()
})

it('saves the note Tomes keeps of the session, once it is in the library', async () => {
  answers['/api/chronicle-library/s1/note'] = { name: 'Session 3.md', text: 'The note.' }
  const saved: string[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  view()
  press('More')
  expect(screen.queryByRole('button', { name: /Obsidian/ })).toBeNull()
  cleanup()
  view({ savedId: 's1' })
  press('More')
  expect(screen.queryByRole('button', { name: /full chronicle as an Obsidian/ })).toBeNull()
  press(/^Save as an Obsidian note/)
  await waitFor(() => expect(saved).toEqual(['Session 3.md']))
})

it('says about how many lines seem to be missing', () => {
  view({ missingLines: 3 })
  expect(screen.getByText(/^About 3 lines seem to be missing/)).toBeTruthy()
})

it('takes out one entry of the run itself, by its place in the list, whatever names the page leaves out', async () => {
  const quote = (line: string) => ({ speaker: 'PC-Beta (Player 1)', line, kind: 'funny' as const })
  const extras = { quotes: [quote('Never.'), quote('No goose.')], jests: ['A goose in a hat.'], gore: [] }
  let now: ExtrasOutput = extras
  const onChangeExtras = vi.fn(async (change: (e: ExtrasOutput) => ExtrasOutput) => {
    now = change(now)
    return true
  })
  view({ chronicle: '', extras, groundedTranscript: '[PC-Beta (Player 1)] No goose.', onChangeExtras })
  press('Remove: PC-Beta: "No goose."')
  await waitFor(() => expect(now.quotes).toEqual([quote('Never.')]))
  expect(now.removed).toMatchObject([{ list: 'quotes', entry: quote('No goose.'), at: 1 }])
  cleanup()
  view({ chronicle: '', extras: now, groundedTranscript: '[PC-Beta (Player 1)] No goose.', onChangeExtras })
  press('Bring back: "No goose."')
  await waitFor(() => expect(now.quotes).toEqual(extras.quotes))
})

it('keeps a choice that could not be saved while another part of the session is read, and saves it with the next try', async () => {
  let now: ExtrasOutput = { quotes: [{ speaker: 'PC-Alpha', line: 'One.' }, { speaker: 'PC-Beta', line: 'Two.' }], jests: [], gore: [] }
  let isDown = true
  const onChangeExtras = vi.fn(async (change: (e: ExtrasOutput) => ExtrasOutput) => {
    if (!isDown) now = change(now)
    return !isDown
  })
  view({ extras: now, onChangeExtras })
  press('Choose quotes')
  fireEvent.keyDown(document, { key: 's' })
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('tab', { name: 'Chronicle' }))
  expect(screen.getByRole('alert').textContent).toContain("aren't saved yet")
  isDown = false
  press('Try again')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  expect(now.quotes[0].choice).toBe('favourite')
})
