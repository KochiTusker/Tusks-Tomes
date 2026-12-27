import { describe, expect, it } from 'vitest'
import { parseOpenRouterTranscript } from './openrouterFormat.js'

describe('parseOpenRouterTranscript', () => {
  it('reads segments and gives each word to the segment holding it, in piece milliseconds', () => {
    const { segments: segs } = parseOpenRouterTranscript(
      {
        segments: [
          { start: 0.5, end: 1.4, text: ' Roll for initiative.' },
          { start: 3.0, end: 3.6, text: ' Nat twenty!' },
        ],
        words: [
          { word: 'Roll', start: 0.52, end: 0.7, confidence: 0.98 },
          { word: 'for', start: 0.7, end: 0.84 },
          { word: 'initiative.', start: 0.84, end: 1.38 },
          { word: 'Nat', start: 3.01, end: 3.2 },
          { word: 'twenty!', start: 3.2, end: 3.59 },
        ],
      },
      5_000,
    )
    expect(segs.map((s) => [s.startMs, s.endMs, s.text, s.words.length])).toEqual([
      [520, 1380, 'Roll for initiative.', 3],
      [3010, 3590, 'Nat twenty!', 2],
    ])
    expect(segs[0].words[0]).toEqual({ startMs: 520, endMs: 700, text: 'Roll', confidence: 0.98 })
    expect(segs[0].words[1].confidence).toBeNull()
  })

  it('clamps a word reported past the end of the piece', () => {
    const { segments: [seg] } = parseOpenRouterTranscript(
      { segments: [{ start: 0, end: 2.4, text: 'yes' }], words: [{ word: 'yes', start: 1.9, end: 2.4 }] },
      2_000,
    )
    expect(seg.words[0]).toMatchObject({ startMs: 1_900, endMs: 2_000 })
    expect(seg.endMs).toBe(2_000)
  })

  it('drops audio-event tags and segments the model calls non-speech, as local Whisper does', () => {
    const { segments: segs } = parseOpenRouterTranscript(
      {
        segments: [
          { start: 0, end: 1, text: 'Thank you.', no_speech_prob: 0.9, avg_logprob: -1.4 },
          { start: 2, end: 3, text: 'Okay.', no_speech_prob: 0.2, avg_logprob: -0.3 },
        ],
        words: [
          { word: 'Thank', start: 0.1, end: 0.4 },
          { word: 'you.', start: 0.4, end: 0.8 },
          { word: '(laughter)', start: 1.2, end: 1.8, type: 'audio_event' },
          { word: 'Okay.', start: 2.1, end: 2.6 },
        ],
      },
      4_000,
    )
    expect(segs.map((s) => s.text)).toEqual(['Okay.'])
    expect(segs[0].words.map((w) => w.text)).toEqual(['Okay.'])
  })

  it('makes one segment from words when the provider sends no segments', () => {
    const { segments: segs } = parseOpenRouterTranscript(
      { text: 'Hello there', words: [{ word: 'Hello', start: 0.2, end: 0.5 }, { word: 'there', start: 0.5, end: 0.9 }] },
      1_000,
    )
    expect(segs).toEqual([
      {
        startMs: 200,
        endMs: 900,
        text: 'Hello there',
        confidence: null,
        words: [
          { startMs: 200, endMs: 500, text: 'Hello', confidence: null },
          { startMs: 500, endMs: 900, text: 'there', confidence: null },
        ],
      },
    ])
  })

  it('returns nothing for an empty answer', () => {
    expect(parseOpenRouterTranscript({ text: '' }, 1_000)).toEqual({ segments: [], doubted: [] })
  })

  it('keeps lines that may be noise, and says how sure the voice check must be of each', () => {
    const of = (text: string, start: number, no_speech_prob?: number) => ({ start, end: start + 1, text, avg_logprob: -0.6, no_speech_prob })
    const lines = [of('Bye.', 0, 0.7), of('Yes.', 2, 0.1), of('I search the old chest.', 4, 0.1), of('Bye.', 6, 0), of('Hey, thanks for watching my little channel!', 8)]
    const { segments, doubted } = parseOpenRouterTranscript(
      { segments: lines, words: lines.map((l) => ({ word: l.text, start: l.start + 0.1, end: l.start + 0.4 })) },
      10_000,
    )
    expect(segments).toHaveLength(5)
    // Everywhere the answer placed the line, not only where its words are.
    expect(doubted.map((d) => [segments.indexOf(d.segment), d.startMs, d.endMs, d.noVoiceBelow])).toEqual([
      [0, 0, 1_000, 0.3],
      [1, 2_000, 3_000, 0.1],
      [3, 6_000, 7_000, 0.3],
      [4, 8_000, 9_000, 0.3],
    ])
  })
})
