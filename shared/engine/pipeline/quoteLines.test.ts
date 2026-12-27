// A quote among the lines of its transcript.
import { describe, expect, it } from 'vitest'
import { quoteLines, reworded, turnsIn, type QuoteRows } from './quoteLines.js'
import type { Quote } from './types.js'

const source = `[DM (Player 3)] The toll is one goose.
[PC-Alpha (Player 1)] One goose? We have no goose.
[PC-Beta (Player 2)] No.
[DM (Player 3)] Then you shall not pass.
[PC-Alpha (Player 1)] What if I am the goose?
[PC-Beta (Player 2)] No.
[DM (Player 3)] The guard thinks about it. "Honk, then."
`
const A = 'PC-Alpha (Player 1)'
const B = 'PC-Beta (Player 2)'
const goose: Quote = { speaker: A, line: 'What if I am the goose?' }
const no: Quote = { speaker: B, line: 'No.' }
const said = (r: QuoteRows) => r.rows.filter((x) => x.isIn).map((x) => x.turns[0].line)
const take = (r: QuoteRows, ...at: number[]): QuoteRows => ({ ...r, rows: r.rows.map((row, i) => (at.includes(i) ? { ...row, isIn: !row.isIn } : row)) })

describe('the lines around a quote', () => {
  it('are the transcript, with the quote where it was said', () => {
    const found = quoteLines(source).rowsOf([goose], 0)
    expect(found).toMatchObject({ isPlaced: true, first: 4, last: 4 })
    expect(found.rows).toHaveLength(7)
    expect(turnsIn(found)).toEqual([{ speaker: A, line: goose.line }])
  })

  it('come in under the name they have there, with a mark where one is skipped', () => {
    const found = quoteLines(source).rowsOf([goose], 0)
    expect(turnsIn(take(found, 3, 6))).toEqual([
      { speaker: 'DM (Player 3)', line: 'Then you shall not pass.' },
      { speaker: A, line: goose.line },
      { speaker: 'DM (Player 3)', line: 'The guard thinks about it. "Honk, then."', gap: true },
    ])
    expect(turnsIn(take(found, 4))).toEqual([])
  })

  it('come in without the quote marks they were written down in', () => {
    expect(quoteLines('[DM] "Honk, then."\n[DM] He says "honk".\n[PC-Alpha] Right then.').rowsOf([{ speaker: 'PC-Alpha', line: 'Right then.' }], 0).rows.map((r) => r.turns[0].line)).toEqual(['Honk, then.', 'He says "honk".', 'Right then.'])
  })

  it('are told apart by the quotes before and after when a line is said twice', () => {
    const lines = quoteLines(source).rowsOf
    expect(lines([no], 0)).toMatchObject({ isPlaced: false, rows: [{ isIn: true, turns: [{ line: 'No.' }] }] })
    const [toll, guard]: Quote[] = [{ speaker: 'DM (Player 3)', line: 'The toll is one goose.' }, { speaker: 'DM (Player 3)', line: 'The guard thinks about it.' }]
    expect(lines([toll, no, goose], 1)).toMatchObject({ isPlaced: true, first: 2 })
    expect(lines([goose, no, guard], 1)).toMatchObject({ isPlaced: true, first: 5 })
    // At an end of the list, or among quotes out of order, it is not guessed.
    for (const [list, i] of [[[goose, no], 1], [[no, goose], 0], [[guard, no, toll], 1]] as const) expect(lines(list, i).isPlaced).toBe(false)
  })

  it('offer the whole of a line the quote has a part of', () => {
    const found = quoteLines(source).rowsOf([{ speaker: A, line: 'We have no goose.' }], 0)
    expect(found.rows[1]).toMatchObject({ isIn: true, whole: 'One goose? We have no goose.', turns: [{ line: 'We have no goose.' }] })
    expect(quoteLines(source).rowsOf([goose], 0).rows[4].whole).toBeUndefined()
  })

  it('take narration and speech split from one line as that line', () => {
    const q: Quote = { speaker: 'DM (Player 3)', line: 'x', exchange: [{ speaker: 'DM (Player 3)', line: 'The guard thinks about it.', how: 'narrated' }, { speaker: 'Guard', line: 'Honk, then.' }] }
    const found = quoteLines(source).rowsOf([q], 0)
    expect(found).toMatchObject({ first: 6, last: 6 })
    expect(found.rows[6].turns).toHaveLength(2)
    expect(found.rows[6].whole).toBeUndefined()
    expect(turnsIn(found)).toEqual(q.exchange)
  })

  it('show one long line of captions once', () => {
    const captions = '[PC-Alpha] What if I\n[PC-Beta] Oh no.\n[PC-Alpha] am the goose?\n'
    const found = quoteLines(captions).rowsOf([{ speaker: 'PC-Alpha', line: goose.line }], 0)
    expect(found.rows.map((r) => [r.isIn, r.turns[0].line])).toEqual([[true, goose.line], [false, 'Oh no.']])
  })

  it('still find a quote the user has put right', () => {
    const fixed = reworded({ speaker: A, line: goose.line }, ' What if I am  the GANDER? ')
    expect(fixed).toEqual({ speaker: A, line: 'What if I am the GANDER?', said: goose.line })
    expect(quoteLines(source).rowsOf([{ ...fixed }], 0)).toMatchObject({ isPlaced: true, first: 4 })
    expect(reworded(fixed, goose.line)).toEqual({ speaker: A, line: goose.line })
    expect(reworded(fixed, '  ')).toBe(fixed)
  })

  it('without a transcript are only the quote itself', () => {
    const q: Quote = { speaker: 'x', line: 'x', exchange: [{ speaker: A, line: 'One.' }, { speaker: B, line: 'Two.', gap: true }] }
    const found = quoteLines(undefined).rowsOf([q], 0)
    expect(said(found)).toEqual(['One.', 'Two.'])
    expect(turnsIn(found)).toEqual(q.exchange)
    expect(turnsIn(take(found, 0))).toEqual([{ speaker: B, line: 'Two.' }])
  })
})

describe('a quote and the next one from the same encounter', () => {
  const pass: Quote = { speaker: 'DM (Player 3)', line: 'Then you shall not pass.' }
  const honk: Quote = { speaker: 'DM (Player 3)', line: 'Honk, then.' }
  it('are joined without what was said between them, which is marked', () => {
    const lines = quoteLines(source)
    expect(lines.isNextNear([pass, honk], 0)).toBe(true)
    expect(lines.linesWithNext([pass, honk], 0)).toEqual([
      { speaker: 'DM (Player 3)', line: 'Then you shall not pass.' },
      { speaker: 'DM (Player 3)', line: 'Honk, then.', gap: true },
    ])
    // One straight after the other leaves nothing out.
    expect(lines.linesWithNext([pass, goose], 0).some((t) => t.gap)).toBe(false)
  })

  it('have a line that both hold once, the fuller of the two', () => {
    const both: Quote = { speaker: 'x', line: 'x', exchange: [{ speaker: A, line: goose.line }, { speaker: 'DM (Player 3)', line: 'The guard thinks about it. "Honk, then."' }] }
    expect(quoteLines(source).linesWithNext([both, honk], 0)).toEqual(both.exchange)
  })

  it('keep the words the user put right, and what the transcript says', () => {
    const fixed = { ...goose, line: 'What if I am the moose?', said: goose.line }
    expect(quoteLines(source).linesWithNext([pass, fixed], 0)[1]).toEqual(fixed)
  })

  // One person's long line, which the transcript has in three.
  const long = `[${A}] what if i am\n[${A}] the goose of legend\n[${A}] and nobody knew it\n[${B}] ok then sure`
  const hum = `[DM (Player 3)] the gate is closed tonight\n[${A}] Hmm.\n[${B}] we could climb over the wall\n[${A}] or dig a long tunnel\n[${B}] then we dig`
  const cutIn = `[${A}] so what if i\n[${B}] oh no\n[${A}] am the goose\n[${A}] of legend\n[${B}] ok then sure`
  const q = (...lines: [string, string, string?][]): Quote => ({ speaker: 'x', line: 'x', exchange: lines.map(([speaker, line, said]) => ({ speaker: speaker.replace('… ', ''), line, ...(said && { said }), ...(speaker.startsWith('… ') && { gap: true as const }) })) })
  const joinedTo = (text: string, a: Quote, b: Quote) => quoteLines(text).linesWithNext([a, b], 0).map((t) => `${t.gap ? '… ' : ''}${t.line}`)
  it.each([
    ['a line whole and its end', long, q([A, 'what if i am the goose of legend and nobody knew it']), q([A, 'and nobody knew it'], [B, 'ok then sure']), ['what if i am the goose of legend and nobody knew it', 'ok then sure']],
    ['a line whole and its middle', long, q([A, 'what if i am the goose of legend and nobody knew it']), q([A, 'the goose of legend']), ['what if i am the goose of legend and nobody knew it']],
    ['two runs that overlap', long, q([A, 'what if i am the goose of legend']), q([A, 'The goose of legend, and nobody knew it.']), ['what if i am the goose of legend', 'and nobody knew it.']],
    ['two parts of one line', `[${A}] one two three four five six seven eight nine ten`, q([A, 'one two three']), q([A, 'seven eight nine']), ['one two three', '… seven eight nine']],
    ['a line one of them corrected', source, q([B, 'No.'], [A, 'What if I am the goose?']), q([A, 'What if I am the moose?', 'What if I am the goose?']), ['No.', 'What if I am the moose?']],
    ['a part one of them corrected', long, q([A, 'what if i am the goose of legend']), q([A, 'the moose of legend', 'the goose of legend']), ['what if i am the moose of legend']],
    ['a first line that is only a sound', hum, q(['DM (Player 3)', 'the gate is closed tonight']), q([A, 'Hmm.'], [B, 'we could climb over the wall'], [A, 'or dig a long tunnel']), ['the gate is closed tonight', 'Hmm.', 'we could climb over the wall', 'or dig a long tunnel']],
    ['a first line the AI tidied', hum, q([A, 'It is shut.'], [B, 'we could climb over the wall'], [A, 'or dig a long tunnel']), q([B, 'then we dig']), ['It is shut.', 'we could climb over the wall', 'or dig a long tunnel', 'then we dig']],
    ['two runs that overlap where someone cut in', cutIn, q([A, 'so what if i am the goose']), q([A, 'what if i am the goose of legend'], [B, 'ok then sure']), ['so what if i am the goose', 'of legend', 'ok then sure']],
    ['a sound both of them have', `[${B}] now look at that\n${hum}`, q([B, 'now look at that'], ['DM (Player 3)', 'the gate is closed tonight'], [A, 'Hmm.']), q([A, 'Hmm.'], [B, 'we could climb over the wall'], [A, 'or dig a long tunnel']), ['now look at that', 'the gate is closed tonight', 'Hmm.', 'we could climb over the wall', 'or dig a long tunnel']],
    ['the start of one, corrected', long, q([A, 'what if i am the goose']), q([A, 'the moose of legend', 'the goose of legend']), ['what if i am', 'the moose of legend']],
    ['a word corrected that was said before', `[${A}] no no the goose says no`, q([A, 'no no the goose says no']), q([A, 'says yes', 'says no']), ['no no the goose says yes']],
    ['what the other left out', hum, q(['DM (Player 3)', 'the gate is closed tonight'], [`… ${A}`, 'or dig a long tunnel']), q([B, 'we could climb over the wall'], [A, 'or dig a long tunnel']), ['the gate is closed tonight', 'we could climb over the wall', 'or dig a long tunnel']],
  ] as const)('have every word of both once: %s', (_, text, a, b, lines) => {
    expect(joinedTo(text, a, b)).toEqual(lines)
  })

  it('have every word of both once and nothing else, in the order said, however they overlap', () => {
    let seed = 7
    const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const word = (i: number) => `word${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`
    const names = [A, B, 'DM (Player 3)']
    let joined = 0
    for (let run = 0; run < 3000; run++) {
      const said: { by: number; text: string; words: number[] }[] = []
      let n = 0
      for (let row = 0; row < 8; row++) {
        // Now and then a line that is only a sound.
        const words = Array.from({ length: upTo(6) ? 1 + upTo(5) : 0 }, () => n++)
        said.push(words.length ? { by: upTo(3), words, text: words.map(word).join(' ') } : { by: upTo(3), words: [], text: `Hm${'m'.repeat(row + 1)}.` })
      }
      const heard = said.map((s) => `[${names[s.by]}] ${s.text}`).join('\n')
      const held: number[][] = []
      const some = (): Quote => {
        const lines: { by: number; text: string; words: number[] }[] = []
        const from = upTo(6)
        for (const { by, text, words } of said.slice(from, from + 2 + upTo(4))) {
          if (!upTo(5)) continue
          // A line can begin or end part of the way in, and run on past someone cutting in.
          const part = words.slice(upTo(4) ? 0 : 1, upTo(4) ? undefined : -1)
          if (words.length && !part.length) continue
          const own = lines.filter((l) => l.by === by).at(-1)
          const isOn = own && part.length && own.words.length && !upTo(2) && !said.some((s) => s.by === by && s.words.some((w) => w > own.words.at(-1)! && w < part[0]))
          if (isOn) {
            own.words.push(...part)
            own.text += ` ${part.map(word).join(' ')}`
          } else lines.push({ by, words: part, text: words.length ? part.map(word).join(' ') : text })
        }
        held.push(lines.flatMap((l) => l.words))
        let end = NaN
        return {
          speaker: 'x',
          line: 'x',
          exchange: lines.map((l) => {
            const gap = l.words[0] > end + 1
            if (l.words.length) end = Math.max(end || 0, l.words.at(-1)!)
            return { speaker: names[l.by], line: l.text, ...(gap && { gap: true as const }) }
          }),
        }
      }
      const [a, b] = [some(), some()]
      if (!a.exchange?.length || !b.exchange?.length || !quoteLines(heard).isNextNear([a, b], 0)) continue
      joined++
      const lines = quoteLines(heard).linesWithNext([a, b], 0).map((t) => ({ ...t, words: t.line.split(' ').flatMap((w) => (/^word/.test(w) ? [Array.from({ length: n }, (_, i) => word(i)).indexOf(w)] : [])) }))
      const spoken = lines.filter((l) => l.words.length)
      const what = `${heard}\n${JSON.stringify([a, b, lines])}`
      expect(lines.every((l) => l.line), what).toBe(true)
      expect(spoken.flatMap((l) => l.words).sort((x, y) => x - y), what).toEqual([...new Set(held.flat())].sort((x, y) => x - y))
      expect(spoken.map((l) => l.words[0]), what).toEqual(spoken.map((l) => l.words[0]).sort((x, y) => x - y))
      let end = NaN
      let isMarked = false
      for (const l of lines) {
        isMarked ||= !!l.gap
        // What was left out beside a sound may be marked before it.
        if (!l.words.length) continue
        expect(isMarked, what).toBe(l.words[0] > end + 1)
        end = Math.max(end || 0, l.words.at(-1)!)
        isMarked = false
      }
    }
    expect(joined).toBeGreaterThan(1000)
  })

  it('are not taken for one when far apart, out of order, or not to be placed', () => {
    const far = source.replace('[PC-Alpha (Player 1)] What if', `[DM (Player 3)] ${Array.from({ length: 201 }, (_, i) => `word${i}`).join(' ')}\n$&`)
    expect(quoteLines(far).isNextNear([pass, goose], 0)).toBe(false)
    expect(quoteLines(source).isNextNear([goose, pass], 0)).toBe(false)
    expect(quoteLines(source).isNextNear([pass, no], 0)).toBe(false)
    expect(quoteLines(source).isNextNear([pass], 0)).toBe(false)
    expect(quoteLines(undefined).isNextNear([pass, goose], 0)).toBe(false)
  })
})
