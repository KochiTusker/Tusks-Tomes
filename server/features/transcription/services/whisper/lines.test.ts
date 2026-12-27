import { describe, expect, it } from 'vitest'
import type { Segment } from './invoke.js'
import { linesOf } from './lines.js'

/** A segment from "word@start-end" in seconds. */
function said(...words: string[]): Segment {
  const read = words.map((w) => {
    const [, text, from, to] = /^(.*)@([\d.]+)-([\d.]+)$/.exec(w)!
    return { text, startMs: Number(from) * 1000, endMs: Number(to) * 1000, confidence: 0.9 }
  })
  return {
    startMs: read[0].startMs,
    endMs: read[read.length - 1].endMs,
    text: read.map((w) => w.text).join(' '),
    words: read,
    confidence: -0.2,
  }
}
const texts = (...segments: Segment[]) => linesOf(segments).map((l) => l.text)

describe('linesOf', () => {
  it('leaves an ordinary segment as it is', () => {
    const segment = said('Hello@1-1.4', 'there.@1.4-2')
    expect(linesOf([segment])).toEqual([segment])
  })

  it('keeps a segment that came without word times', () => {
    const segment: Segment = { startMs: 0, endMs: 900, text: 'and I', words: [], confidence: null }
    expect(linesOf([segment, said('will@1-2')])[0]).toEqual(segment)
  })

  it('splits a segment where the speaker was silent for over two seconds', () => {
    expect(texts(said('Fine.@1-2', 'Right.@4-5'))).toEqual(['Fine. Right.'])
    expect(texts(said('Fine.@1-2', 'Right.@4.1-5'))).toEqual(['Fine.', 'Right.'])
  })

  it('gives a word left before a long silence to the line it opens', () => {
    const lines = linesOf([said('a@1-1.2', 'lovely@1.2-2', 'name@2-2.5', 'I@2.5-3.4', 'will@20-20.2', 'go@20.2-20.5')])
    expect(lines.map((l) => [l.text, l.startMs, l.endMs])).toEqual([
      ['a lovely name', 1000, 2500],
      ['I will go', 20000, 20500],
    ])
    expect(lines[1].words[0]).toMatchObject({ text: 'I', startMs: 20000, endMs: 20000 })
  })

  it('leaves no line behind for a word that stood alone', () => {
    expect(texts(said('You@1-1.5', 'see@9-9.2', 'two@9.2-9.5', 'guards@9.5-10'))).toEqual(['You see two guards'])
  })

  it('mends a sentence Whisper broke after its first word', () => {
    const lines = linesOf([said('they@1-1.2', 'left@1.2-2', "it's@2-2.2"), said('not@2.2-2.4', 'mine@2.4-3')])
    expect(lines.map((l) => [l.text, l.startMs])).toEqual([['they left', 1000], ["it's not mine", 2000]])
  })

  it('leaves alone a word that may well end the line', () => {
    // "you" and "it" end sentences, so a break in mid-talk is no sign.
    expect(texts(said('I@1-1.2', 'love@1.2-1.5', 'you@1.5-2'), said('come@2-2.3', 'back@2.3-3'))).toEqual(['I love you', 'come back'])
    expect(texts(said('neither@1-1.2', 'am@1.2-1.4', 'I@1.4-2'), said('come@2-2.3', 'back@2.3-3'))).toEqual(['neither am I', 'come back'])
    expect(texts(said('what@1-1.2', 'do@1.2-1.4', 'you@1.4-2', 'come@9-9.3'))).toEqual(['what do you', 'come'])
    expect(texts(said('It@1-1.2', 'was@1.2-1.5', 'I.@1.5-2', 'Come@9-9.3'))).toEqual(['It was I.', 'Come'])
  })

  it('moves "you" or "the" across a long silence only when the line it opens goes on in small letters', () => {
    expect(texts(said('Fine.@1-2', 'you@2-2.4', 'roll@20-20.3', 'first@20.3-21'))).toEqual(['Fine.', 'you roll first'])
    expect(texts(said('I@1-1.2', 'love@1.2-1.5', 'you@1.5-2', 'Roll@20-20.3', 'it@20.3-21'))).toEqual(['I love you', 'Roll it'])
  })

  it('leaves alone words that close a line as often as they open one, in any language', () => {
    expect(texts(said('I@1-1.2', 'think@1.2-1.5', 'so@1.5-2', 'next@20-21'))).toEqual(['I think so', 'next'])
    expect(texts(said('nicht@1-1.5', 'was@1.5-2', 'egal@20-21'))).toEqual(['nicht was', 'egal'])
  })

  it('goes by the written line when the words came without punctuation, and keeps what it says', () => {
    const line: Segment = { ...said('well@1-1.5', 'so@1.5-1.8', 'did@1.8-2', 'I@2-2.4'), text: 'Well, so did I.' }
    expect(texts(line, said('come@2.4-3'))).toEqual(['Well, so did I.', 'come'])
    const cut: Segment = { ...line, words: said('well@1-1.5', 'then@1.5-2', 'I@2-2.4').words, text: 'Well, then, I' }
    expect(texts(cut, said('ran@2.4-3'))).toEqual(['Well, then,', 'I ran'])
    // A text that ends on something else than the last timed word stays whole.
    expect(texts({ ...cut, text: 'Well, then, I (sighs)' }, said('ran@2.4-3'))).toEqual(['Well, then, I (sighs)', 'ran'])
  })

  it('leaves a line alone when some of its text has no timed word and would be lost', () => {
    const line: Segment = { ...said('I@1.6-1.9'), text: 'Yeah, I' }
    expect(texts(line, said('think@2.1-2.4', 'so.@2.4-3'))).toEqual(['Yeah, I', 'think so.'])
  })

  it('keeps a shortened line in front of the one it gave its word to', () => {
    // whisper.cpp can time a line's first word before the line itself.
    const line: Segment = { ...said('Well,@1.9-1.96', 'I@1.96-2.05'), startMs: 2000 }
    expect(linesOf([line, said('think@2.05-2.4', 'so.@2.4-2.8')]).map((l) => [l.text, l.startMs, l.endMs])).toEqual([
      ['Well,', 1900, 1960],
      ['I think so.', 1960, 2800],
    ])
  })

  it('does not join a trailing "I" to something said much later in another segment', () => {
    expect(texts(said('and@1-1.2', 'then@1.2-1.5', 'I@1.5-2'), said('roll@30-31'))).toEqual(['and then I', 'roll'])
  })

  it('never loses, adds or reorders a word', () => {
    const track = [said('so@1-2', 'I@9-10', "I'm@20-21"), said('a@21-21.2', 'bard@21.2-22', 'and@22-22.4', 'the@40-40.2'), said('cat@40.2-41')]
    const words = (s: Segment[]) => s.flatMap((l) => l.words.map((w) => w.text))
    expect(words(linesOf(track))).toEqual(words(track))
    expect(texts(...track).join(' ')).toBe(words(track).join(' '))
  })
})
