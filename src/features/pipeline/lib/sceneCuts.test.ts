// Scene-break cuts (pipeline goal G5): the chronicle's parts end where a
// scene does when a break falls late enough in a part, and are otherwise cut
// exactly as chunkText cuts them.
import { describe, expect, it } from 'vitest'
import { SCENE_BAND, chunkText, chunkTextAtScenes, sceneBreakOffsets } from '@shared/engine/pipeline/chunker'

const talk = (n: number, who = 'PC-Alpha (Player)') =>
  Array.from({ length: n }, (_, i) => `[${who}] Line ${i} of the argument about the gate, which goes on.`).join('\n')

describe('scene breaks', () => {
  it('finds the DM moving the story on, dividers and long pauses, never a player saying the words', () => {
    const text = [
      '[DM (DM)] You stand at the gate.',
      '[PC-Alpha (Player)] Meanwhile I check my pack.',
      '[DM (DM)] The next morning, you reach the ferry.',
      '---',
      '[DM (DM)] Fine.',
    ].join('\n')
    const lines = sceneBreakOffsets(text).map((o) => text.slice(o).split('\n')[0])
    expect(lines).toEqual(['[DM (DM)] The next morning, you reach the ferry.', '---'])

    const parens = '(DM) Fine.\n(PC-Alpha) Meanwhile I wait.\n(DM) Meanwhile, at the inn, the innkeeper counts coin.'
    expect(sceneBreakOffsets(parens).map((o) => parens.slice(o, o + 15))).toEqual(['(DM) Meanwhile,'])

    // Grounding can join a transcript's lines into one: a tag inside a line counts.
    const joined = '(DM) Fine. (PC-Alpha) I wait. (DM) The next morning, you set off.'
    expect(sceneBreakOffsets(joined).map((o) => joined.slice(o, o + 20))).toEqual(['(DM) The next mornin'])

    const stamped = '[0:01:00] a\n[0:01:30] b\n[0:05:00] c'
    expect(sceneBreakOffsets(stamped).map((o) => stamped.slice(o, o + 9))).toEqual(['[0:05:00]'])
  })

  it('ends a part at a break in the last quarter of its room', () => {
    const target = 4_000
    const before = talk(48) // about 3,500 characters: past SCENE_BAND of the room
    expect(before.length).toBeGreaterThan(target * SCENE_BAND)
    const text = `${before}\n[DM (DM)] Hours later, you reach the ferry.\n${talk(40, 'PC-Beta (Player)')}`
    const sized = chunkText(text, target)
    const scened = chunkTextAtScenes(text, target)
    expect(sized[0].endsWith('Hours later, you reach the ferry.')).toBe(false)
    expect(scened[0]).toBe(before)
    expect(scened[1].startsWith('[DM (DM)] Hours later')).toBe(true)
    expect(scened.every((c) => c.length <= target)).toBe(true)
    expect(scened.length).toBe(sized.length)
  })

  it('cuts as before with no break', () => {
    const plain = talk(120)
    expect(chunkTextAtScenes(plain, 4_000)).toEqual(chunkText(plain, 4_000))
  })

  it('leaves no slivers between breaks, loses nothing and stays within the room', () => {
    const scene = (i: number) => `[DM (DM)] Hours later, scene ${i} begins.\n${talk(30 + (i % 7) * 9)}`
    const text = Array.from({ length: 60 }, (_, i) => scene(i)).join('\n')
    const target = 12_000
    const parts = chunkTextAtScenes(text, target)
    expect(parts.every((c) => c.length <= target)).toBe(true)
    expect(parts.slice(0, -1).every((c) => c.length >= target / 2)).toBe(true)
    expect(parts.join(' ').replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''))
    // Ending at scenes costs a few more parts, never many.
    expect(parts.length).toBeLessThanOrEqual(Math.ceil(chunkText(text, target).length * 1.2))
    // A break too early in a part does not cut it short.
    const early = `${talk(5)}\n[DM (DM)] Hours later, you reach the ferry.\n${talk(110)}`
    expect(chunkTextAtScenes(early, 4_000)[0].length).toBeGreaterThan(2_000)
  })

  it('does not read a DM reaching for a sword as a new scene', () => {
    const text = '[DM (DM)] Fine.\n[DM (DM)] The goblin snarls at you as you reach for your sword.'
    expect(sceneBreakOffsets(text)).toEqual([])
  })
})

describe('a transcript with no blank lines', () => {
  const lines = (tag: (i: number) => string) =>
    Array.from({ length: 200 }, (_, i) => `${tag(i)}This is line number ${i} of the game. It goes on.`)

  it.each([
    ['bracket tags', (i: number) => `[PC-${i % 3}] `],
    ['name-and-colon tags', () => 'DM: '],
  ])('keeps every line break when it is cut (%s)', (_, tag) => {
    const transcript = lines(tag)
    const chunks = chunkText(transcript.join('\n'), 2000)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 2000)).toBe(true)
    expect(chunks.join('\n').split('\n')).toEqual(transcript)
  })

  it('does not cut inside a sentence of hard-wrapped prose', () => {
    const wrapped = Array.from({ length: 60 }, () => 'The caravan rolls slowly towards the old\ngates while the guards keep watch.').join('\n')
    const chunks = chunkText(wrapped, 500)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((c) => c.length <= 500 && c.startsWith('The caravan') && c.endsWith('watch.'))).toBe(true)
  })

  it('cuts unpunctuated captions between lines', () => {
    const captions = Array.from({ length: 100 }, (_, i) => `and then we go to door number ${i}`)
    const chunks = chunkText(captions.join('\n'), 500)
    expect(chunks.every((c) => c.length <= 500)).toBe(true)
    expect(chunks.join('\n').split('\n')).toEqual(captions)
  })

  it('still cuts a single line that is too long at sentence ends', () => {
    const long = 'The orc charges. '.repeat(200).trim()
    const chunks = chunkText(`Before.\n${long}\nAfter.`, 500)
    expect(chunks.every((c) => c.length <= 500 && /[.]$/.test(c))).toBe(true)
  })
})
