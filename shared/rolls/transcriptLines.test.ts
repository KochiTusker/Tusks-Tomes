import { expect, it } from 'vitest'
import { transcriptLines } from './transcriptLines.js'

it('reads speaker tags, untagged lines after them and the loud marker', () => {
  const text = '[PC-Alpha (Player 1)] I attack. [loud]\n\nTwice.\r\n[Dungeon Master (DM)]: Go on.'
  expect(transcriptLines(text)).toEqual([
    { speaker: 'PC-Alpha (Player 1)', text: 'I attack.' },
    { speaker: 'PC-Alpha (Player 1)', text: 'Twice.' },
    { speaker: 'Dungeon Master (DM)', text: 'Go on.' },
  ])
  expect(transcriptLines('No tags here.')).toEqual([{ speaker: null, text: 'No tags here.' }])
})

it('reads the tags of a pasted transcript, but not a stage direction or a stray colon', () => {
  const who = (text: string) => transcriptLines(text).map((l) => l.speaker)
  expect(who('(DM) Go.\n(PC-Alpha) I do.\n(DM) Good.\n(PC-Alpha) Yes.')).toEqual(['DM', 'PC-Alpha', 'DM', 'PC-Alpha'])
  expect(who('DM: Go.\nPC-Alpha: I do.\nDM: Good.\nPC-Alpha: Yes.')).toEqual(['DM', 'PC-Alpha', 'DM', 'PC-Alpha'])
  expect(who('(laughs) Oh no.\nWait: what?\nRight.')).toEqual([null, null, null])
})

it('reads who spoke when a pasted transcript puts the time first', () => {
  const styles: Array<(time: string, name: string, words: string) => string> = [
    (t, n, w) => `[${t}] ${n}: ${w}`,
    (t, n, w) => `[${t}] (${n}) ${w}`,
    (t, n, w) => `(${t}) ${n}: ${w}`,
    (t, n, w) => `${t} ${n}: ${w}`,
    (t, n, w) => `${t} - ${n}: ${w}`,
    (t, n, w) => `[${t} --> ${t}] ${n}: ${w}`,
    (t, n, w) => `[${t}] [${n}] ${w}`,
  ]
  for (const line of styles) {
    const text = [line('00:01:02', 'PC-Alpha', 'I attack.'), line('00:01:09', 'DM', 'Roll.'), line('00:01:12', 'PC-Alpha', 'A nine.'), line('1:01:12', 'DM', 'Miss.')].join('\n')
    expect(transcriptLines(text)).toEqual([
      { speaker: 'PC-Alpha', text: 'I attack.' },
      { speaker: 'DM', text: 'Roll.' },
      { speaker: 'PC-Alpha', text: 'A nine.' },
      { speaker: 'DM', text: 'Miss.' },
    ])
  }
  // One caption at a time, as the dice read a recording.
  expect(transcriptLines('7:30 we meet at the gate.')).toEqual([{ speaker: null, text: '7:30 we meet at the gate.' }])
  expect(transcriptLines('12:30 at the gate, then.\nFine.\nGood.')[0].text).toBe('12:30 at the gate, then.')
})

it('takes a sound in brackets for nobody where the names are written another way', () => {
  const text = 'PC-Alpha: Hello.\n[laughs]\nDM: Hello.\nPC-Alpha: A door.\nDM: Locked.'
  expect(transcriptLines(text).map((l) => l.speaker)).toEqual(['PC-Alpha', 'PC-Alpha', 'DM', 'PC-Alpha', 'DM'])
})
