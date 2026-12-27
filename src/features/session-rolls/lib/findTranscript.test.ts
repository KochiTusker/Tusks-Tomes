import { describe, expect, it } from 'vitest'
import type { ChronicleSummary } from '@/features/library'
import { readRollFile, type RollFile } from '@shared/rolls/rollFile'
import { evening, ORDINARY, type Evening } from '../../../../test/fixtures/rolls/table'
import { againstText, findChronicle, findTranscript } from './findTranscript'

// The invented evenings all start on 8 January 2027, 19:00 UTC.
const [ONE, TWO] = [evening(21, ORDINARY), evening(24, ORDINARY)]
const fileOf = (e: Evening): RollFile => {
  const check = readRollFile(e.csv)
  if (!check.ok) throw new Error(check.reason)
  return check.sessions[0].file
}
const textOf = (e: Evening) => e.cues.map((c) => `[${c.speaker}] ${c.text}`).join('\n')
const chronicle = (id: string, createdAt: string, more: Partial<ChronicleSummary> = {}): ChronicleSummary => ({
  id, createdAt, campaign: 'Harbour Run', sessionNumber: 1, wordCount: 1, hasExtras: false, hasCondensed: false, hasGroundedTranscript: true, hasChronicle: true, ...more,
})

describe('findChronicle', () => {
  const texts: Record<string, string> = { one: textOf(ONE), two: textOf(TWO), 'two-reforged': textOf(TWO), blank: 'Nothing was rolled.' }
  const find = (e: Evening, list: ChronicleSummary[]) => findChronicle(fileOf(e), list, async (id) => texts[id])

  it('goes by the numbers read aloud, whatever the dates and session numbers say, and takes the newest copy', async () => {
    const all = [
      chronicle('two-reforged', '2027-02-03T10:00:00Z', { sessionNumber: 9 }),
      chronicle('two', '2027-02-02T10:00:00Z', { sessionNumber: 9 }),
      chronicle('one', '2027-02-01T10:00:00Z', { sessionNumber: 9 }),
    ]
    expect(await find(ONE, all)).toEqual({ id: 'one', how: 'numbers' })
    expect(await find(TWO, all)).toEqual({ id: 'two-reforged', how: 'numbers' })
  })

  it('looks on past the first dozen chronicles when none of those fits', async () => {
    const others = Array.from({ length: 30 }, (_, i) => chronicle('blank', `2027-02-01T10:00:${10 + i}Z`, { sessionNumber: i }))
    expect(await find(ONE, [...others, chronicle('one', '2027-02-02T10:00:00Z')])).toEqual({ id: 'one', how: 'numbers' })
  })

  it('guesses from the date only when one evening’s chronicle followed within the week', async () => {
    const next = chronicle('blank', '2027-01-10T10:00:00Z')
    expect(await find(ONE, [next])).toEqual({ id: 'blank', how: 'date' })
    expect(await find(ONE, [next, chronicle('blank', '2027-01-12T10:00:00Z', { sessionNumber: 2 })])).toBeNull()
    expect(await find(ONE, [chronicle('blank', '2027-03-10T10:00:00Z')])).toBeNull()
    expect(await find(ONE, [chronicle('one', '2027-01-01T10:00:00Z')])).toBeNull()
  })
})

describe('findTranscript', () => {
  const recordings = [{ sessionId: 'rec-two', startedAt: '2027-01-09T09:00:00Z' }, { sessionId: 'rec-one', startedAt: '2027-01-20T09:00:00Z' }]
  const captions = async (id: string) => (id === 'rec-one' ? ONE.cues : TWO.cues)

  it('uses the recording of that evening, with its times', async () => {
    const found = await findTranscript(fileOf(ONE), textOf(ONE), recordings, captions)
    expect(found).toMatchObject({ times: 'recording', sure: true })
    expect(Math.abs(found.offset - ONE.offset)).toBeLessThan(30)
  })

  it('goes by order alone when no recording fits', async () => {
    const found = await findTranscript(fileOf(ONE), textOf(ONE), recordings.slice(0, 1), captions)
    expect(found).toMatchObject({ times: 'order', offset: 0, sure: true })
    const late = found.cues.filter((c, i) => Math.abs(c.at + ONE.offset - ONE.cues[i].at) > 150)
    expect(late.length / found.cues.length).toBeLessThan(0.05)
  })

  it('says so when the dice are not in the transcript', () => {
    expect(againstText(fileOf(ONE), textOf(TWO)).sure).toBe(false)
    expect(againstText(fileOf(ONE), '')).toMatchObject({ sure: false, heard: 0 })
  })
})
