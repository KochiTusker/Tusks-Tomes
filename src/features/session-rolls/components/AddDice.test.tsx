// @vitest-environment jsdom
//
// Adding a file as a user does: one with two evenings, one of a session
// already chronicled; names; reading. What comes of it is in DiceTab.test.tsx.
// The AI is a stand-in at chunkedGenerate; everything after it is the real
// code, and the server is an in-memory copy of /api/session-rolls.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ChunkedGenerateArgs } from '@/features/pipeline'
import type { ReceivedSessionFile } from '@shared/contracts/foundryLink'
import type { SessionRollsRecord, SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { copiesIn } from '@shared/rolls/copies'
import { evening, ORDINARY, TIDY } from '../../../../test/fixtures/rolls/table'

const { chunkedGenerate, chronicleRunning } = vi.hoisted(() => ({ chunkedGenerate: vi.fn(), chronicleRunning: vi.fn() }))
vi.mock('@/features/pipeline', () => ({
  tryParseJson: (raw: string) => {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  },
  chunkedGenerate,
  chronicleRunning,
  fetchRunSettings: async () => ({ runSpendCapUsd: 0 }),
}))
vi.mock('@/features/providers', () => ({ clearRunSpendCap: vi.fn(), getRunSpend: () => null, meteredDollars: () => 0 }))
vi.mock('@/features/routing', () => {
  const phase = { cloudProvider: 'gemini', model: 'small-model', phaseTarget: { target: 'cloud' }, override: false }
  return { autoResolveSession: async () => ({ phases: { phase1: phase, phase2: phase, phase3: phase, phase4: phase, phase6: phase } }) }
})
const { chronicles } = vi.hoisted(() => ({ chronicles: vi.fn() }))
vi.mock('@/features/library', () => ({
  CHRONICLE_LIBRARY_EVENT: 'x',
  listChronicles: chronicles.mockImplementation(async () => [
    { id: 'c-one', createdAt: '2027-01-10T10:00:00Z', campaign: 'Harbour Run', sessionNumber: 4, hasGroundedTranscript: true },
    { id: 'c-two', createdAt: '2027-01-20T10:00:00Z', campaign: 'Harbour Run', sessionNumber: 9, hasGroundedTranscript: true },
  ]),
  getChronicle: async (id: string) => ({ id, campaign: 'Harbour Run', groundedTranscript: textOf(id === 'c-one' ? ONE : TWO) }),
}))
vi.mock('@/features/transcription', () => ({ listSessions: async () => [], sbvDownloadUrl: (id: string) => id }))
vi.mock('@/features/corrections', () => ({ getSpeakers: async () => ({ version: 1, speakers: [] }) }))
const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('sonner', () => ({ toast }))

const [ONE, TWO] = [evening(21, TIDY, 12), evening(24, ORDINARY, 20)]
const textOf = (e: typeof ONE) => e.cues.map((c) => `[${c.speaker}] ${c.text}`).join('\n')
const rowsOf = (csv: string) => csv.trim().split('\r\n').slice(1)
const BOTH = [ONE.csv.trim(), ...rowsOf(TWO.csv).map((r) => r.replaceAll('2027-01-08', '2027-01-15').replaceAll('Creature-Kappa', 'Old Stabby').replace('Old Stabby,Player-Three', 'Old Stabby,someone'))].join('\r\n')

let settings: { sessionRolls: boolean }
let saved: Map<string, SessionRollsRecord>
let names: unknown
let arrived: ReceivedSessionFile[]
beforeEach(() => {
  settings = { sessionRolls: true }
  saved = new Map()
  arrived = []
  names = { links: {} }
  chronicleRunning.mockResolvedValue(false)
  chunkedGenerate.mockReset().mockImplementation(async (args: ChunkedGenerateArgs) => {
    for (const i of args.chunks.keys()) await args.onChunkDone(i, '[]')
  })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } })
    if (url === '/api/settings') return json(settings)
    if (url === '/api/foundry/received') return json({ sessions: arrived })
    if (url.startsWith('/api/foundry/received/')) {
      const one = arrived.find((r) => url.endsWith(r.id))!
      if (!body) return json(one)
      if (one.digest === body.digest) one.state = body.state
      return json({ settled: one.digest === body.digest })
    }
    if (url.startsWith('/api/session-rolls/names')) return json(body ? ((names = { links: body.links, dm: body.dm }), names) : names)
    if (url === '/api/session-rolls' && body) return saved.set(body.foundrySessions.join(), body), json({ id: body.foundrySessions.join() })
    if (url === '/api/session-rolls') {
      return json({
        evenings: [...saved].map(([id, r]) => ({ ...r, id, counted: r.result.turns.filter((t) => t.status === 'counted').length, review: r.result.turns.filter((t) => t.status === 'review').length })),
      })
    }
    return json(saved.get(decodeURIComponent(url.split('/').at(-1)!)))
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

import { redoDice } from '../lib/redoDice'
import { AddDice } from './AddDice'

async function openWith(csv: string, forChronicle: string | null = null, onRead?: (ids: string[]) => boolean) {
  render(<AddDice saved={[]} forChronicle={forChronicle} onClose={() => {}} onRead={onRead} />)
  fireEvent.change(screen.getByLabelText('Dice file from Foundry'), { target: { files: [new File([csv], 'dice.csv')] } })
}
const evenings = () => [...document.querySelectorAll<HTMLElement>('[data-roll-session]')]
const chosen = (li: HTMLElement) => within(li).getByLabelText<HTMLSelectElement>(/Belongs to/).value

describe('AddDice', () => {
  it('finds the chronicle of each evening in one file, whatever the session number, and says the times are rough', async () => {
    await openWith(BOTH)
    await waitFor(() => expect(evenings()).toHaveLength(2))
    await waitFor(() => expect(document.querySelectorAll('[data-roll-times=order]')).toHaveLength(2))
    expect(evenings().map(chosen)).toEqual(['c-one', 'c-two'])
    expect(evenings()[0].textContent).toMatch(/8 January 2027|January 8, 2027/)
    expect(evenings()[0].textContent).toMatch(/Matched by the numbers read aloud/)
    expect(evenings()[0].textContent).toMatch(/no times, so the dice are matched by their order only/)
  })

  it('leaves tests out, beside a game or on their own, and takes one back in with one press', async () => {
    const tried = (session: string, from: number) => [0, 60].map((s) => `${session},t${from + s},,${from + s},roll,Monster-One,Table-GM,attack,Claw,14,,,,,,,,,,`)
    const start = 's-tests,x1,,0,start,,Table-GM,,,,,,,,,,"Tusk session file version 1, foundry, started 2027-01-12 19:00:00 UTC",,,'
    const [label] = rowsOf(ONE.csv)[0].split(',')
    // Two real evenings, a test hours after the first, and a session of tests.
    await openWith([BOTH, ...tried(label, 20_000), start, ...tried('s-tests', 5)].join('\r\n'))
    await waitFor(() => expect(evenings()).toHaveLength(4))
    await waitFor(() => expect(document.querySelectorAll('[data-roll-test=looks]')).toHaveLength(2))
    expect(await screen.findByRole('button', { name: 'Read the dice of 2 evenings' })).toBeTruthy()
    expect(evenings()[1].textContent).toMatch(/Left out of every total/)

    fireEvent.click(within(evenings()[1]).getByRole('button', { name: 'This was a real game' }))
    await waitFor(() => expect(chosen(evenings()[1])).toBe('c-one'))
    expect(evenings()[1].textContent).toMatch(/Read as one evening with the other session/)
    fireEvent.click(within(evenings()[1]).getByRole('button', { name: 'This was only a test' }))
    await waitFor(() => expect(document.querySelector('[data-roll-test=user]')).toBeTruthy())
  })

  it('does not call a real evening a test because it has no chronicle yet', async () => {
    await openWith(evening(77, TIDY, 12).csv.replaceAll('2027-01-08', '2027-03-05'))
    await waitFor(() => expect(evenings()).toHaveLength(1))
    expect(evenings()[0].textContent).toMatch(/No chronicle fits by itself/)
    expect(document.querySelector('[data-roll-test]')).toBeNull()
  })

  it('puts a file that fits nothing with the session it was added from', async () => {
    await openWith(evening(77, TIDY, 12).csv.replaceAll('2027-01-08', '2027-03-05'), 'c-two')
    await waitFor(() => expect(evenings()).toHaveLength(1))
    expect(chosen(evenings()[0])).toBe('c-two')
  })

  it('reads every evening at one press, saves each and leaves the list empty', async () => {
    await openWith(BOTH)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 2 evenings' }))
    await waitFor(() => expect(saved.size).toBe(2))
    await waitFor(() => expect(evenings()).toHaveLength(0))
    const [first] = saved.values()
    expect(first).toMatchObject({ chronicleIds: ['c-one'], campaign: 'Harbour Run', times: 'order', fileName: 'dice.csv' })
    expect(first.reading.model).toBe('small-model (same as Audit)')
    expect(first.result.turns.some((t) => t.status === 'counted')).toBe(true)
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/2 evenings are read and saved.*No chronicle was changed/))
  })

  it('says whose dice were read, and not to open the session where that is done', async () => {
    const onRead = vi.fn(() => true)
    await openWith(ONE.csv, null, onRead)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(onRead).toHaveBeenCalledWith(['c-one']))
    expect(toast.success).toHaveBeenCalledWith('The dice of 1 evening are read and saved. No chronicle was changed.')
  })

  it('keeps the evenings that were read when a later one fails', async () => {
    const onRead = vi.fn(() => true)
    await openWith(BOTH, null, onRead)
    const button = await screen.findByRole('button', { name: 'Read the dice of 2 evenings' })
    const answers = chunkedGenerate.getMockImplementation()!
    chunkedGenerate.mockImplementationOnce(answers).mockRejectedValueOnce(new Error('No connection.'))
    fireEvent.click(button)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No connection.', expect.anything()))
    expect(saved.size).toBe(1)
    expect(evenings().map(chosen)).toEqual(['c-two'])
    expect(onRead).not.toHaveBeenCalled()
  })

  it('remembers a name the user settles, and reads by it', async () => {
    await openWith(BOTH)
    const who = await screen.findByLabelText<HTMLSelectElement>('Who is Old Stabby?')
    expect(who.value).toBe('')
    fireEvent.change(who, { target: { value: 'PC-Beta (Player-Two)' } })
    await waitFor(() => expect(names).toMatchObject({ links: { 'Old Stabby': 'PC-Beta (Player-Two)' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Read the dice of 2 evenings' }))
    await waitFor(() => expect(evenings()).toHaveLength(0))
    const [, second] = saved.values()
    expect(second.result.turns.find((t) => t.who === 'Old Stabby')?.owner).toBe('PC-Beta (Player-Two)')
  })

  it('changes only the name that was picked, whatever else was settled meanwhile', async () => {
    await openWith(BOTH)
    const who = await screen.findByLabelText<HTMLSelectElement>('Who is Old Stabby?')
    names = { links: { 'Creature-Kappa': 'dm' } }
    fireEvent.change(who, { target: { value: 'PC-Beta (Player-Two)' } })
    await waitFor(() => expect(names).toMatchObject({ links: { 'Creature-Kappa': 'dm', 'Old Stabby': 'PC-Beta (Player-Two)' } }))
  })

  it('reads an evening again for Reforge, keeping what the user settled and names changed meanwhile', async () => {
    await openWith(ONE.csv)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    const [[id, before]] = saved
    const asked = chunkedGenerate.mock.calls.length
    const answers = chunkedGenerate.getMockImplementation()!
    chunkedGenerate.mockImplementationOnce(async (args: ChunkedGenerateArgs) => {
      names = { links: { 'PC-Alpha': 'dm' } }
      await answers(args)
    })
    await redoDice({ eveningIds: [id], chronicleId: 'c-one', reader: { key: 'k', label: 'big-model', route: {} }, signal: new AbortController().signal, onPart: () => {} })
    expect(chunkedGenerate.mock.calls.length).toBeGreaterThan(asked)
    const after = saved.get(id)!
    expect(after).toMatchObject({ chronicleIds: ['c-one'], csv: before.csv, fileName: 'dice.csv', reading: { model: 'big-model' } })
    // The server keeps the answers of a record that comes without them.
    expect(after).not.toHaveProperty('decisions')
    expect(after.result.turns.find((t) => t.who === 'PC-Alpha')?.owner).toBe('dm')
  })

  it('reads two sessions given to one chronicle as one evening, and leaves one out when asked', async () => {
    await openWith(BOTH)
    await waitFor(() => expect(document.querySelectorAll('[data-roll-times]')).toHaveLength(2))
    fireEvent.change(within(evenings()[1]).getByLabelText(/Belongs to/), { target: { value: 'c-one' } })
    expect(await screen.findByRole('button', { name: 'Read the dice of 1 evening' })).toBeTruthy()
    expect(evenings()[1].textContent).toMatch(/Read as one evening with the other session/)
    fireEvent.change(within(evenings()[1]).getByLabelText(/Belongs to/), { target: { value: '' } })
    await waitFor(() => expect(evenings()[0].textContent).not.toMatch(/Read as one evening/))
  })

  it('leaves out, before asking an AI, an evening saved together with another one, and reads the rest', async () => {
    await openWith(BOTH)
    await screen.findByRole('button', { name: 'Read the dice of 2 evenings' })
    fireEvent.change(within(evenings()[1]).getByLabelText(/Belongs to/), { target: { value: 'c-one' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    const asked = chunkedGenerate.mock.calls.length
    fireEvent.change(screen.getByLabelText('Dice file from Foundry'), { target: { files: [new File([ONE.csv], 'dice.csv')] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^Not read: .*saved together with another session/), expect.anything()))
    expect(chunkedGenerate).toHaveBeenCalledTimes(asked)
    expect(saved.size).toBe(1)
  })

  it('asks no AI about dice that are not in the transcript, and says why', async () => {
    await openWith(ONE.csv)
    await waitFor(() => expect(document.querySelector('[data-roll-times=order]')).toBeTruthy())
    fireEvent.change(screen.getByLabelText(/Belongs to/), { target: { value: 'c-two' } })
    await waitFor(() => expect(document.querySelector('[data-roll-times=unsure]')?.textContent).toMatch(/couldn't be placed in the transcript/))
    fireEvent.click(screen.getByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    expect(chunkedGenerate).not.toHaveBeenCalled()
  })

  it('replaces neither half when the second is read worse than before', async () => {
    await openWith(ONE.csv)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    const [[id, record]] = saved
    saved.set('half', record)
    const before = new Map(saved)
    const answers = chunkedGenerate.getMockImplementation()!
    chunkedGenerate.mockImplementation(async (args: ChunkedGenerateArgs) => {
      for (const i of args.chunks.keys()) await args.onChunkDone(i, i ? '[]' : 'No idea.')
    })
    chunkedGenerate.mockImplementationOnce(answers)
    const onPart = vi.fn()
    await expect(redoDice({ eveningIds: [id, 'half'], chronicleId: 'c-one', reader: { key: 'k', label: 'big-model', route: {} }, signal: new AbortController().signal, onPart })).rejects.toThrow(/no usable answer|could use/)
    expect(onPart.mock.calls[0]).toEqual([0, 2 * record.reading.parts])
    expect([...saved]).toEqual([...before])
  })

  it('does not start while a chronicle is being written, and refuses a file that is something else', async () => {
    chronicleRunning.mockResolvedValue(true)
    await openWith(ONE.csv)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/A chronicle is being written/), expect.anything()))
    expect(saved.size).toBe(0)
    fireEvent.change(screen.getByLabelText('Dice file from Foundry'), { target: { files: [new File(['a,b\n1,2'], 'shopping.csv')] } })
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^shopping.csv: This is not a roll file/), expect.anything()))
  })
})

describe('sessions that came over from Foundry by themselves', () => {
  const [first, second] = copiesIn(BOTH)!
  const arrive = (id: string, copy: typeof first, more: Partial<ReceivedSessionFile> = {}) =>
    arrived.push({ id, session: copy.session, csv: copy.csv, digest: `${id}-1`, origin: 'https://table-alpha.example', receivedAt: '2027-02-01T10:00:00Z', state: 'waiting', test: false, ...more })
  const show = () => render(<AddDice saved={[]} forChronicle={null} onClose={() => {}} />)
  const states = () => arrived.map((r) => r.state)

  it('shows them with their chronicles as a chosen file would, reads them and settles them', async () => {
    arrive('a', first)
    arrive('b', second)
    show()
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-one', 'c-two']))
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 2 evenings' }))
    await waitFor(() => expect(saved.size).toBe(2))
    await waitFor(() => expect(states()).toEqual(['done', 'done']))
    expect(evenings()).toHaveLength(0)
  })

  it('keeps one that was left out, and brings it back', async () => {
    arrive('a', first)
    show()
    fireEvent.click(await screen.findByRole('button', { name: /^Leave out/ }))
    await waitFor(() => expect(states()).toEqual(['left-out']))
    expect(evenings()).toHaveLength(0)
    fireEvent.click(await screen.findByRole('button', { name: 'Bring back' }))
    await waitFor(() => expect(evenings()).toHaveLength(1))
    expect(states()).toEqual(['waiting'])
  })

  it('does not ask again about dice already read from a file, and does when there is more', async () => {
    await openWith(first.csv)
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    cleanup()
    arrive('a', first)
    show()
    await waitFor(() => expect(states()).toEqual(['done']))
    expect(evenings()).toHaveLength(0)
    cleanup()
    const more = `${first.csv}\r\n${first.csv.split('\r\n').at(-2)!.replace(first.ids.at(-2)!, 'one-more')}`
    arrived = []
    arrive('a', { ...first, csv: more }, { digest: 'a-2' })
    show()
    await waitFor(() => expect(evenings()).toHaveLength(1))
    expect(states()).toEqual(['waiting'])
  })

  it('keeps the chronicle the user chose when the rest of the session arrives', async () => {
    arrive('a', first)
    show()
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-one']))
    fireEvent.change(within(evenings()[0]).getByLabelText(/Belongs to/), { target: { value: 'c-two' } })
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-two']))
    arrived[0] = { ...arrived[0], digest: 'a-2' }
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.filter(([u]) => u === '/api/foundry/received/a')).toHaveLength(2))
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-two']))
  })

  it('says why one cannot be read, once', async () => {
    arrive('a', { ...first, csv: 'a,b\r\n1,2' })
    show()
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 50))
    expect(toast.error).toHaveBeenCalledTimes(1)
  })
})

describe('two campaigns in one Foundry game', () => {
  const tagged = (csv: string, id: string, name: string) => csv.trim().split('\r\n').map((row, i) => `${row},${i ? `${name},${id}` : 'campaign,campaign_id'}`).join('\r\n')
  const library = (...campaigns: string[]) => campaigns.map((campaign, i) => ({ id: i ? 'c-two' : 'c-one', createdAt: '2027-01-10T10:00:00Z', campaign, sessionNumber: 4 + i, hasGroundedTranscript: false }))
  const show = (csv: string, savedBefore: Partial<SessionRollsSummary>[] = []) => {
    render(<AddDice saved={savedBefore as SessionRollsSummary[]} forChronicle={null} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Dice file from Foundry'), { target: { files: [new File([csv], 'dice.csv')] } })
  }
  const line = () => document.querySelector('[data-foundry-campaign]')?.textContent

  it('says nothing about it in a file without one', async () => {
    show(ONE.csv)
    await waitFor(() => expect(evenings()).toHaveLength(1))
    expect(line()).toBeUndefined()
  })

  it('asks for a campaign it does not know, and remembers the answer with the dice', async () => {
    chronicles.mockResolvedValue(library('Harbour Run', 'Marsh Lights'))
    show(tagged(ONE.csv, 'c9', 'Friday group'))
    await waitFor(() => expect(line()).toMatch(/Campaign in Foundry: Friday group.*doesn't know this one yet/))
    expect(chosen(evenings()[0])).toBe('')
    fireEvent.change(within(evenings()[0]).getByLabelText(/Belongs to/), { target: { value: 'c-one' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
    await waitFor(() => expect(saved.size).toBe(1))
    expect([...saved.values()][0]).toMatchObject({ foundryCampaign: 'c9', campaign: 'Harbour Run' })
  })

  it('looks only among the chronicles of a campaign it knows, by tag before name, and says when another is chosen', async () => {
    chronicles.mockResolvedValue(library('Harbour Run', 'Marsh Lights'))
    show(tagged(ONE.csv, 'c9', 'Harbour Run'), [{ id: 'e', chronicleIds: [], foundrySessions: [], foundryCampaign: 'c9', campaign: 'Marsh Lights' }])
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-two']))
    expect(line()).toBe('Campaign in Foundry: Harbour Run.')
    fireEvent.change(within(evenings()[0]).getByLabelText(/Belongs to/), { target: { value: 'c-one' } })
    await waitFor(() => expect(line()).toMatch(/of another campaign. Is that right/))
  })

  it('knows a campaign by its lasting id, whatever either is called now', async () => {
    const [one, two] = library('Harbour Run', 'Silver Marsh')
    chronicles.mockResolvedValue([{ ...one, campaignId: 'id-1' }, { ...two, campaignId: 'id-2' }])
    show(tagged(ONE.csv, 'c9', 'Friday group'), [{ id: 'e', chronicleIds: [], foundrySessions: [], foundryCampaign: 'c9', campaign: 'Marsh Lights', campaignId: 'id-2' }])
    await waitFor(() => expect(evenings().map(chosen)).toEqual(['c-two']))
    expect(line()).toBe('Campaign in Foundry: Friday group.')
  })

  describe('named after its dice were read', () => {
    const readAs = async (csv: string) => {
      show(csv)
      await waitFor(() => expect(evenings()).toHaveLength(1))
      fireEvent.change(within(evenings()[0]).getByLabelText(/Belongs to/), { target: { value: 'c-one' } })
      fireEvent.click(await screen.findByRole('button', { name: 'Read the dice of 1 evening' }))
      await waitFor(() => expect(saved.size).toBe(1))
      cleanup()
    }
    const arrives = (csv: string) => {
      arrived = [{ id: 'a', session: copiesIn(csv)![0].session, csv, digest: 'a-2', origin: 'https://table-alpha.example', receivedAt: '2027-02-01T10:00:00Z', state: 'waiting', test: false }]
      render(<AddDice saved={[]} forChronicle={null} onClose={() => {}} />)
    }
    const only = () => [...saved.values()][0]

    it('is learned without asking again, and stays through another reading', async () => {
      chronicles.mockResolvedValue(library('Harbour Run', 'Marsh Lights'))
      await readAs(ONE.csv)
      expect(only().foundryCampaign).toBeUndefined()
      arrives(tagged(ONE.csv, 'c9', 'Friday group'))
      await waitFor(() => expect(arrived[0].state).toBe('done'))
      expect(only()).toMatchObject({ foundryCampaign: 'c9', campaign: 'Harbour Run' })
      expect(evenings()).toHaveLength(0)
      await redoDice({ eveningIds: [...saved.keys()], chronicleId: 'c-one', reader: { key: 'k', label: 'big-model', route: {} }, signal: new AbortController().signal, onPart: () => {} })
      expect(only()).toMatchObject({ foundryCampaign: 'c9', reading: { model: 'big-model' } })
    })

    it('is shown again when the GM corrects it to another campaign Tomes knows', async () => {
      chronicles.mockResolvedValue(library('Harbour Run', 'Marsh Lights'))
      await readAs(tagged(ONE.csv, 'c1', 'Harbour Run'))
      arrives(tagged(ONE.csv, 'c2', 'Marsh Lights'))
      await waitFor(() => expect(evenings()).toHaveLength(1))
      expect(arrived[0].state).toBe('waiting')
      expect(only().foundryCampaign).toBe('c1')
    })
  })
})
