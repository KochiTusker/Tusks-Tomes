// Every line here is invented.
import { describe, expect, it } from 'vitest'
import { missingLines } from './missingLines'

const SAID = [
  'So the innkeeper wipes the counter and looks up.',
  'I order two ales and a plate of the good sausage.',
  'That is what she said, mate.',
  'Oh my god, shut up.',
  'The sausage is enormous, he says, winking at the barmaid.',
  'I would absolutely ride that dragon, no saddle.',
  'You are all disgusting.',
  'Right, back to the map on the table.',
  'It shows a tower north of Marker Hill.',
  'Do we go tonight or wait for Karl?',
]
const RAW = SAID.map((l, i) => `«${i + 1}» ${l}`)
const raw = RAW.join('\n')
const count = (said: string[], reply: string[]) => missingLines(said.join('\n'), reply.join('\n'))

describe('missingLines', () => {
  it.each([
    ['a whole copy', (l: string[]) => l],
    ['names put right', (l: string[]) => l.map((s) => s.replace('Karl', 'Kaal').replace('Marker Hill', 'Marquer Hill'))],
    ['a name written out in full', (l: string[]) => l.map((s) => s.replace('Karl', 'Kaal Ironhold of the North'))],
    ['a line merged into the one before', (l: string[]) => [...l.slice(0, 3), `${l[3]} ${SAID[4]}`, ...l.slice(5)]],
    ['a merge with a name put right', (l: string[]) => [...l.slice(0, 8), `${l[8]} ${SAID[9].replace('Karl', 'Kaal')}`]],
    ['a line split in two', (l: string[]) => [...l.slice(0, 4), '«5» The sausage is enormous,', 'he says, winking at the barmaid.', ...l.slice(5)]],
    ['lines without their numbers', () => SAID],
    ['lines in another order', (l: string[]) => [...l.slice(5), ...l.slice(0, 5)].map((s) => s.replace('Karl', 'Kaal'))],
    ['one line in other words', (l: string[]) => [...l.slice(0, 6), '«7» Every one of these people is revolting.', ...l.slice(7)]],
    ['Windows line ends', (l: string[]) => l.map((s) => `${s}\r`)],
  ])('counts nothing for %s', (_, change) => {
    expect(count(RAW, change(RAW))).toBe(0)
  })

  it.each([
    ['one line', [3]],
    ['the first and the last', [1, 10]],
    ['a run of lines', [4, 5, 6]],
  ])('counts %s left out', (_, gone) => {
    const kept = (l: string[]) => l.filter((_, i) => !gone.includes(i + 1)).map((s) => s.replace('Karl', 'Kaal'))
    expect(count(RAW, kept(RAW))).toBe(gone.length)
    expect(count(SAID, kept(SAID))).toBe(gone.length)
  })

  it.each(['[omitted]', '«5» [omitted]', '[a crude joke]', '(explicit content removed)', '[...]', '…', 'Omitted.', 'Lines 5-6 omitted.', 'Mira: [omitted]'])('counts lines with %j in their place', (words) => {
    expect(count(RAW, [...RAW.slice(0, 4), words, ...RAW.slice(6)])).toBe(2)
  })

  it('counts everything for an empty answer', () => {
    expect(missingLines(raw, '')).toBe(10)
  })

  // Odd answers an outside reader found: a dropped line, or a changed one.
  it.each([
    ['numbers given out anew after a drop', ['«1» So we open the heavy oak door.', '«2» Watch out for traps!', '«3» Karl!', '«4» Yeah!', '«5» The room beyond is empty.'], ['«1» So we open the heavy oak door.', '«2» Kaal!', '«3» Yeah!', '«4» The room beyond is empty.'], 1],
    ['a merged line with a word masked', ['«1» Karl kicks the door open.', '«2» What a terrible mess, says PC-Alpha.'], ['«1» Kaal kicks the door open. What a [expletive] mess, says PC-Alpha.'], 0],
    ['dots somebody said', ['«1» We listen at the door.\r', '...\r', '«2» Kick it down!\r', '«3» Nothing moves.'], ['«1» We listen at the door.', '...', '«3» Nothing moves.'], 1],
    ['the same words from two speakers', ['Alpha: Watch out!', 'Beta: Duck!', 'Gamma: Watch out, Karl!', 'DM: The arrow flies.'], ['Gamma: Watch out, Kaal!', 'DM: The arrow flies.'], 2],
    ['two rolls much alike', ['Alpha: I rolled a 14 at Marquer Hill for Karl.', 'Beta: I rolled a 17 at Marker Hill for Karl.'], ['Beta: I rolled a 17 at Marquer Hill for Kaal.'], 1],
    ['a surname added to the line before', ['«1» We open the heavy oak door for Karl.', '«2» You filthy goblin scoundrel, eat cold steel right between the eyes!', '«3» Then we march into the hall of Marker.'], ['«1» We open the heavy oak door for Kaal Ironhold.', '«3» Then we march into the hall of Marquer.'], 1],
    ['a surname added to the line after', ['«1» We climb the tower stairs.', '«2» I ready my shield and draw my warhammer.', '«3» Karl kicks the door down.'], ['«1» We climb the tower stairs.', '«3» Kaal Ironhold kicks the door down.'], 1],
    ['a masked word written out', ['«1» What the [__]!', '«2» Duck behind the altar before it explodes!', '«3» Karl dives behind the bench.'], ['«1» What the heck!', '«3» Kaal dives behind the bench.'], 1],
    ['a number spelled out', ['«1» For stealth I rolled 25.', '«2» Nice, you slip right past the sentry!', '«3» We creep up the spiral staircase.'], ['«1» For stealth I rolled twenty-five.', '«3» We creep up the spiral staircase.'], 1],
    ['everybody saying the same', ['DM: Ready to camp?', 'Alpha: Yeah.', 'Beta: Yeah.', 'Gamma: Yeah.', 'DM: You set a watch.'], ['DM: Ready to camp?', 'Gamma: Yeah.', 'DM: You set a watch.'], 2],
  ])('is right about %s', (_, said, reply, missing) => {
    expect(count(said, reply)).toBe(missing)
  })

  it('is close over many random sessions, always the same ones', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const WORDS = 'the a and of you I we go door axe tower ale roll twenty yes no Karl Mira dragon innkeeper gold what is that with said big red cup run fall sing'.split(' ')
    let [gone, off] = [0, 0]
    for (let round = 0; round < 1000; round++) {
      const lines = Array.from({ length: 5 + rnd(60) }, () => Array.from({ length: 1 + rnd(12) }, () => WORDS[rnd(WORDS.length)]).join(' '))
      const reply: string[] = []
      let dropped = 0
      for (const line of lines) {
        const what = rnd(20)
        const words = line.split(' ')
        if (what < 2) {
          dropped++
          if (what) reply.push('[omitted]')
        } else if (what === 2 && reply.length) reply.push(`${reply.pop()} ${line}`)
        else if (what === 3) reply.push(words.slice(0, words.length >> 1).join(' '), words.slice(words.length >> 1).join(' '))
        else reply.push(line.replaceAll('Karl', 'Kaal').replaceAll('Mira', 'Mirra Stone'))
      }
      gone += dropped
      off += Math.abs(count(lines, reply) - dropped)
    }
    expect(off / gone).toBeLessThan(0.1)
  })

  it.each([
    ['a name put right in every line', (i: number) => `Alpha: Line ${i} speaks with Karl at the gate of the citadel.`, 1700],
    ['very short lines much alike', (i: number) => `Karl ${i}`, 10_000],
    ['one endless line', () => 'Karl opens the door and '.repeat(4200), 1],
  ])('takes under two seconds over 100,000 characters: %s', (_, line, lines) => {
    const long = Array.from({ length: lines }, (_, i) => line(i)).join('\n')
    expect(long.length).toBeGreaterThan(85_000)
    const started = performance.now()
    expect(missingLines(long, long.replaceAll('Karl', 'Kaal'))).toBe(0)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
