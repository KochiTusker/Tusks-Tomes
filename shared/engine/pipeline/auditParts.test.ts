import { describe, expect, it } from 'vitest'
import { auditParts, rawBeside } from './auditParts'
import { chunkText } from './chunker'
import { detachSpeakers, reattachSpeakers } from './speakerDetach'

// Each line carries its own number, so a part shows which moments it holds.
const WORDS = 'the door opens slowly and a light turns above old water while somebody laughs'.split(' ')
const line = (n: number) => `line${n} ${Array.from({ length: 6 + (n % 11) }, (_, i) => WORDS[(n * 7 + i * (1 + (n % 5))) % WORDS.length]).join(' ')}.`
const TAGS = ['[Dungeon Master (DM)]', '[PC-Alpha (Name)]', '[PC-Beta (Name)]']
const session = (lines: number, tagged: boolean) =>
  Array.from({ length: lines }, (_, i) => (tagged ? `${TAGS[i % 3]} ${line(i)}` : line(i))).join('\n')

/** What grounding hands on: cut without its speaker tags, joined, tags put back. */
function grounded(raw: string, size: number, correct = (s: string) => s): string {
  const detached = detachSpeakers(raw)
  return reattachSpeakers(chunkText(detached.stripped, size).map(correct).join('\n\n'), detached).transcript
}

const moments = (s: string) => [...s.matchAll(/line(\d+)\b/g)].map((m) => Number(m[1]))

describe('the audit reads each part beside the same part of the raw transcript', () => {
  for (const tagged of [true, false]) {
    for (const [groundSize, auditSize] of [[2_000, 2_000], [3_000, 2_000], [2_000, 5_000]]) {
      it(`to the end of the session (${tagged ? 'speaker tags' : 'plain'}, ${groundSize} and ${auditSize})`, () => {
        const raw = session(600, tagged)
        const parts = auditParts(raw, grounded(raw, groundSize), auditSize)
        for (const part of parts) {
          expect(moments(part.raw)).toEqual(moments(part.grounded))
          expect(part.grounded.length).toBeLessThanOrEqual(auditSize)
        }
        expect(parts.flatMap((p) => moments(p.grounded))).toEqual(Array.from({ length: 600 }, (_, i) => i))
      })
    }
  }

  it('when grounding rewrote words and dropped lines', () => {
    const raw = session(600, true)
    const text = grounded(raw, 2_000, (s) =>
      s.replace(/somebody/g, 'Morvan Vayne').split('\n').filter((_, i) => i % 9 !== 4).join('\n'))
    for (const part of auditParts(raw, text, 2_000)) {
      const inRaw = new Set(moments(part.raw))
      const missing = moments(part.grounded).filter((n) => !inRaw.has(n))
      // A cut beside a dropped line may land a line either side of it.
      expect(missing.length).toBeLessThanOrEqual(1)
    }
  })
})

it('pairs text written without spaces or line breaks', () => {
  const text = Array.from({ length: 900 }, (_, i) => `门${String.fromCodePoint(0x4e00 + ((i * 37) % 900))}开了${'慢'.repeat(i % 7)}。`).join('')
  for (const part of auditParts(text, text, 2_000)) expect(part.raw).toBe(part.grounded)
})

it('keeps a short session whole, and nothing for an empty one', () => {
  expect(auditParts('we go', 'We go.', 2_000)).toEqual([{ raw: 'we go', grounded: 'We go.' }])
  expect(auditParts('we go', '', 2_000)).toEqual([])
})

it('sends no more raw text than fits where grounding lost a passage', () => {
  const raw = session(600, false)
  const lines = raw.split('\n')
  const parts = auditParts(raw, [...lines.slice(0, 100), ...lines.slice(500)].join('\n'), 2_000)
  for (const part of parts) expect(part.raw.length).toBeLessThanOrEqual(4_000)
  expect(moments(parts.at(-1)?.raw ?? '')).toEqual(moments(parts.at(-1)?.grounded ?? ''))
})

it('leaves no part without raw text when the raw transcript is much the shorter', () => {
  for (const part of auditParts('alpha '.repeat(200), 'omega '.repeat(1_200), 1_500)) expect(part.raw).not.toBe('')
})

it('shares the raw transcript out in proportion when no words match', () => {
  const parts = auditParts('alpha '.repeat(500), 'omega '.repeat(500), 1_000)
  expect(parts.length).toBeGreaterThan(2)
  for (const part of parts) expect(Math.abs(part.raw.length - part.grounded.length)).toBeLessThan(20)
})

describe('the raw text beside one part, for a part read again later', () => {
  const raw = session(600, true)
  const parts = auditParts(raw, grounded(raw, 2_000), 2_000)

  it('is the raw text the audit read', () => {
    for (const part of parts) expect(moments(rawBeside(raw, part.grounded) ?? '')).toEqual(moments(part.raw))
  })
  it('is found for a part cut another way, as an earlier version cut it', () => {
    const [part] = chunkText(grounded(raw, 2_000), 2_000).slice(7)
    expect(moments(rawBeside(raw, part) ?? '')).toEqual(moments(part))
  })
  it('is not stretched by a phrase another scene shares', () => {
    const shared = 'so what do we want to do about it now then'
    const [part] = chunkText(session(600, true), 2_000).slice(9)
    const found = moments(rawBeside(`${shared}\n${raw}`, `${part}\n${shared}`) ?? '')
    expect(found).toEqual(expect.arrayContaining(moments(part)))
    // The added phrase makes the part a line longer than its raw text.
    expect(found.length).toBeLessThanOrEqual(moments(part).length + 1)
  })
  it('is not taken from another scene that shares a few words', () => {
    const shared = 'so what do we want now then'
    expect(rawBeside(`${shared}\n${raw}`, `${'omega '.repeat(50)}\n${shared}`)).toBeNull()
  })
  it('is found where letters change length in lower case', () => {
    const turkish = Array.from({ length: 600 }, (_, i) => `line${i} İsmet İnci walked over hill ${i} past the İzmir gate`)
    expect(rawBeside(turkish.join('\n'), turkish.slice(500, 510).join('\n'))).toBe(turkish.slice(500, 510).join('\n'))
  })
  it('is null when nothing matches', () => {
    expect(rawBeside(raw, 'omega '.repeat(50))).toBeNull()
  })
})
