// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as lore from './useLoreDocuments'

const note = { id: 'A.md', relPath: 'A.md', name: 'A.md', text: 'As it was.' }
const inPlace = (documents: object[]) => ({ found: true, source: 'input-folder', documents })

let reply: object
const asked = vi.fn(async () => Response.json(reply))

beforeEach(async () => {
  vi.stubGlobal('fetch', asked)
  reply = { found: true, documents: [] }
  await lore.readLoreAfresh()
  asked.mockClear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const texts = async () => (await lore.readLoreForRun()).map((d) => d.text)

it('starts a chronicle from the notes as they are now', async () => {
  reply = inPlace([note])
  await lore.refreshLoreDocuments()
  reply = inPlace([{ ...note, text: 'As it is now.' }])
  expect(await texts()).toEqual(['As it is now.'])
})

it.each([
  ['shows its empty place', inPlace([])],
  ['shows only the map Tomes keeps', { ...inPlace([{ ...note, id: '__vault-map__' }]), source: 'obsidian-vault' }],
  ['is gone, so the Output folder answers', { found: true, documents: [] }],
])('keeps the notes loaded when their drive %s', async (_name, away) => {
  reply = inPlace([note])
  await lore.refreshLoreDocuments()
  reply = away
  lore.followInputFolder(true)
  expect(asked).toHaveBeenCalledTimes(1)
  expect(await texts()).toEqual(['As it was.'])
})

it.each([
  ['its empty place', inPlace([])],
  ['the Output folder', { found: true, documents: [] }],
])('reads the notes once their folder is back, when the page had read %s', async (_name, away) => {
  reply = away
  await lore.refreshLoreDocuments()
  reply = inPlace([note])
  lore.followInputFolder(false)
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
  expect(await texts()).toEqual(['As it was.'])
  lore.followInputFolder(false)
  expect(asked).toHaveBeenCalledTimes(3)
})

it('does not use notes asked for before a folder was left out', async () => {
  let late!: (r: Response) => void
  asked.mockImplementationOnce(() => new Promise<Response>((resolve) => (late = resolve)))
  const before = lore.refreshLoreDocuments()
  reply = inPlace([])
  await lore.readNotesAgain()
  late(Response.json(inPlace([note])))
  await before
  expect(asked).toHaveBeenCalledTimes(2)
  reply = inPlace([])
  expect(await texts()).toEqual([])
})

it('shows an empty folder as empty when the user asked for it to be read', async () => {
  reply = inPlace([note])
  await lore.refreshLoreDocuments()
  reply = inPlace([])
  expect((await lore.refreshLoreDocuments()).documents).toEqual([])
})

it('does not wait for good on a folder that does not answer', async () => {
  reply = inPlace([note])
  await lore.refreshLoreDocuments()
  vi.useFakeTimers()
  asked.mockImplementationOnce(() => new Promise(() => {}))
  const told = vi.spyOn(toast, 'warning')
  const begun = texts()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await begun).toEqual(['As it was.'])
  expect(told).not.toHaveBeenCalled()
})

it('begins without notes when their folder never answered, and says so', async () => {
  const told = vi.spyOn(toast, 'warning')
  vi.useFakeTimers()
  asked.mockImplementationOnce(() => new Promise(() => {}))
  const begun = texts()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(await begun).toEqual([])
  expect(told).toHaveBeenCalledWith(expect.stringContaining('without your notes'), expect.anything())
})
