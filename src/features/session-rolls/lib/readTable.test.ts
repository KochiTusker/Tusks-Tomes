import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChunkedGenerateArgs } from '@/features/pipeline'
import type { TablePart } from '@shared/rolls/tableParts'

const { chunkedGenerate, spent, cap } = vi.hoisted(() => ({ chunkedGenerate: vi.fn(), spent: { usd: 0 }, cap: { usd: 0 } }))
vi.mock('@/features/pipeline', () => ({
  tryParseJson: (raw: string) => {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  },
  chunkedGenerate,
  fetchRunSettings: vi.fn(),
}))
vi.mock('@/features/providers', () => ({ clearRunSpendCap: vi.fn(), getRunSpend: () => null, meteredDollars: () => spent.usd }))
const { settings } = vi.hoisted(() => ({ settings: vi.fn() }))
vi.mock('@shared/engine/platform/apiClient', () => ({ apiJson: settings }))
vi.mock('@/features/routing', () => ({ autoResolveSession: vi.fn() }))

import { autoResolveSession } from '@/features/routing'
import { readTable, startReading, tableReaders } from './readTable'

const part = (n: number): TablePart => ({
  before: [],
  rollers: ['PC-Alpha'],
  lines: [{ speaker: 'PC-Alpha (Player 1)', at: n, text: `${n} damage.` }],
})
const answer = (n: number) => JSON.stringify([{ turn: 1, who: 'PC-Alpha', fact: 'damage', number: n, line: 1, said: `${n} damage` }])

/** Answers each part in order; a list gives one answer per time asked. */
function model(replies: (prompt: string) => string) {
  chunkedGenerate.mockImplementation(async (args: ChunkedGenerateArgs) => {
    for (const [i, chunk] of args.chunks.entries()) await args.onChunkDone(i, replies(args.buildRequest(chunk, i, args.chunks.length).userPrompt))
  })
}
const run = async (parts: TablePart[]) =>
  readTable({
    parts, owners: new Map(), dm: null, reader: { key: 'k', label: 'small-model', route: { modelOverride: 'small-model' } },
    allowance: await startReading(), signal: new AbortController().signal, onPart: () => {},
  })

beforeEach(() => {
  chunkedGenerate.mockReset()
  spent.usd = 0
  cap.usd = 0
  settings.mockReset().mockImplementation(async () => ({ runSpendCapUsd: cap.usd }))
})

describe('readTable', () => {
  it('asks once per part and keeps the parts apart', async () => {
    model((p) => answer(Number(/(\d+) damage\.$/.exec(p)![1])))
    const got = await run([part(11), part(12)])
    expect(got).toMatchObject({ parts: 2, unread: 0, rejected: 0, model: 'small-model' })
    expect(got.turns.map((t) => t.facts[0].number)).toEqual([11, 12])
    expect(chunkedGenerate).toHaveBeenCalledTimes(1)
  })

  it('asks an unusable part once more, then leaves it unread', async () => {
    model((p) => (p.includes('12 damage.') ? 'I would rather not.' : answer(11)))
    const got = await run([part(11), part(12)])
    expect(got).toMatchObject({ unread: 1 })
    expect(chunkedGenerate).toHaveBeenCalledTimes(2)
    const again = chunkedGenerate.mock.calls[1][0] as ChunkedGenerateArgs
    expect(again.chunks).toHaveLength(1)
    expect(again.chunks[0]).toMatch(/Your last answer was not a JSON array/)
  })

  it('is no reading at all when not one part gets a usable answer', async () => {
    model(() => 'I would rather not.')
    await expect(run([part(11), part(12)])).rejects.toThrow('no answer Tomes could use')
  })

  it('asks nothing when there is nothing to ask', async () => {
    expect(await run([])).toMatchObject({ parts: 0, turns: [] })
    expect(chunkedGenerate).not.toHaveBeenCalled()
  })

  it('stops at the spending limit, counting only its own spending', async () => {
    cap.usd = 1
    spent.usd = 5
    model(() => {
      spent.usd += 0.6
      return answer(11)
    })
    await expect(run([part(11), part(11), part(11)])).rejects.toThrow('this has cost $1.20 of your $1.00 limit')
  })

  it('keeps counting when a chronicle run starts the meter again', async () => {
    cap.usd = 1
    const allowance = await startReading()
    spent.usd = 0.7
    allowance.check()
    spent.usd = 0.1
    allowance.check()
    spent.usd = 0.5
    expect(() => allowance.check()).toThrow('this has cost $1.20 of your $1.00 limit')
  })

  it('sends nothing when the limit cannot be read', async () => {
    settings.mockResolvedValueOnce({ settingsProblem: { kind: 'damaged' } })
    await expect(startReading()).rejects.toThrow(/spending limit isn't known. Nothing was sent/)
    settings.mockRejectedValueOnce(new Error('HTTP 500'))
    await expect(startReading()).rejects.toThrow(/Nothing was sent/)
  })
})

describe('tableReaders', () => {
  it('offers each model already chosen for a step once, the audit’s first', async () => {
    const cloud = (model: string) => ({ cloudProvider: 'gemini', geminiTier: 'paid', model, phaseTarget: { target: 'cloud' }, override: false })
    vi.mocked(autoResolveSession).mockResolvedValue({
      phases: { phase1: cloud('small'), phase2: cloud('small'), phase3: cloud('big'), phase4: cloud('small'), phase6: cloud('big') },
    } as never)
    expect((await tableReaders()).map((r) => r.label)).toEqual(['small (same as Audit)', 'big (same as Chronicle)'])
    expect(autoResolveSession).toHaveBeenCalledWith({ dryRun: true })
    vi.mocked(autoResolveSession).mockResolvedValue(null)
    expect(await tableReaders()).toEqual([])
  })
})
