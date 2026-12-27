import { describe, expect, it } from 'vitest'
import type { ExtrasOutput, Quote } from './types.js'
import { combineExtras } from './reforge.js'
import { readyToShare } from './readyToShare.js'
import { buildMarkdown } from './chronicleMarkdown.js'
import { bringBack, decisionsIn, removeEntry, removedFrom, removedTurns, withoutRemoved } from './removedEntries.js'
import { normalizeQuote } from './quotes.js'

const q = (...lines: Array<[string, string]>): Quote => normalizeQuote({ kind: 'funny', ...(lines.length > 1 ? { exchange: lines.map(([speaker, line]) => ({ speaker, line })) } : { speaker: lines[0][0], line: lines[0][1] }) })!
const HAT = q(['PC-Alpha', 'I would like to offer the goose my second best hat.'], ['DM', 'It is not a hat goose.'], ['PC-Alpha', 'Everyone is a hat goose with the right hat.'])
const TOLL = q(['PC-Beta', 'I refuse to pay a toll to poultry.'])
const BRIDGE = q(['DM', 'The bridge is out.'], ['PC-Beta', 'Then the bridge and I have that in common.'])
const JEST = 'PC-Beta loses an argument about bread with the goose.'
const LINES = [{ speaker: 'PC-Beta', line: 'You cannot butter both sides of a philosophy.' }, { speaker: 'DM', line: 'The goose can and it does so slowly.' }]
const EXTRAS: ExtrasOutput = { quotes: [HAT, TOLL, BRIDGE], jests: [JEST, 'The cart is sold twice.'], gore: ['A scarecrow is beheaded for nothing.'], exchanges: { [JEST]: LINES } }
const at = (n: number) => `2027-01-01T00:00:0${n}Z`
const shown = ({ quotes, jests, gore }: ExtrasOutput) => ({ quotes, jests, gore })

describe('removing an entry', () => {
  it('takes it out of its list, with the lines behind it, and changes nothing else', () => {
    const next = removeEntry(EXTRAS, 'jests', 0, at(1))
    expect(shown(next)).toEqual({ ...shown(EXTRAS), jests: ['The cart is sold twice.'] })
    expect(next.exchanges).toBeUndefined()
    expect(removedFrom(next)).toEqual([{ list: 'jests', entry: JEST, at: 0, when: at(1), lines: LINES }])
    expect(removeEntry(EXTRAS, 'gore', 5, at(1))).toBe(EXTRAS)
  })
  it('puts every one back where it was, in whatever order', () => {
    const orders = [[0, 1, 2], [2, 1, 0], [1, 2, 0], [1, 0, 2]]
    for (const order of orders) {
      let now = EXTRAS
      for (let i = 0; i < 3; i++) now = removeEntry(now, 'quotes', i === 0 ? 1 : 0, at(i))
      now = removeEntry(now, 'jests', 0, at(4))
      expect(now.quotes).toEqual([])
      const gone = removedFrom(now)
      for (const i of [...order, 3]) now = bringBack(now, gone[i])
      expect(now).toEqual(EXTRAS)
      expect(bringBack(now, gone[0])).toBe(now)
    }
  })
})

describe('lists made again', () => {
  const removed = removeEntry(removeEntry(EXTRAS, 'quotes', 0, at(1)), 'jests', 0, at(1))
  it('start afresh, and the others keep what was removed from them', () => {
    const next = combineExtras(EXTRAS, removed, ['quotes'])
    expect(shown(next)).toEqual({ ...shown(EXTRAS), jests: removed.jests })
    expect(removedFrom(next)).toEqual([{ list: 'jests', entry: JEST, at: 0, when: at(1), lines: LINES }])
    expect(combineExtras(EXTRAS, removed, ['quotes', 'jests', 'gore'])).toEqual(EXTRAS)
  })
})

describe('entries added to a list', () => {
  const removed = [0, 0].reduce((e) => removeEntry(e, 'quotes', 0, at(1)), EXTRAS)
  const fresh: ExtrasOutput = {
    quotes: [q(['DM', 'It hisses.'], ['PC-Alpha', 'I would like to offer the goose my second best hat.'], ['DM', 'It is not a hat goose.']), q(['PC-Beta', 'I refuse to pay a toll to poultry!'], ['DM', 'It honks.']), BRIDGE],
    jests: ['PC-Alpha offers a hat.'],
    gore: [],
    exchanges: { 'PC-Alpha offers a hat.': [{ speaker: 'PC-Alpha', line: 'I would like to offer the goose my second best hat.' }, { speaker: 'DM', line: 'It is not a hat goose.' }] },
  }
  it('leave out what was removed, cut elsewhere or under another list too', () => {
    const next = withoutRemoved(fresh, decisionsIn(removed))
    expect(shown(next)).toEqual({ quotes: [BRIDGE], jests: [], gore: [] })
    expect(withoutRemoved(fresh, decisionsIn(EXTRAS))).toBe(fresh)
    expect(withoutRemoved(fresh, decisionsIn(bringBack(removed, removedFrom(removed)[1]))).quotes).toEqual([fresh.quotes[1], BRIDGE])
  })
  it('keep a long scene that only repeats a short removed line, and other jokes of the same words', () => {
    const one = removeEntry({ quotes: [q(['PC-Beta', 'I blame the goose.'])], jests: [], gore: [] }, 'quotes', 0, at(1))
    const long = q(['DM', 'The mayor asks who set fire to the mill.'], ['PC-Alpha', 'We were nowhere near the mill at the time.'], ['PC-Beta', 'I blame the goose.'], ['DM', 'The mayor writes that down very carefully.'])
    expect(withoutRemoved({ quotes: [long, q(['PC-Beta', 'I blame the goose!'])], jests: [], gore: [] }, decisionsIn(one)).quotes).toEqual([long])
  })
  it('takes a line or a jest that differs in the word that matters for another one', () => {
    const gone = [q(['PC-Beta', 'I attack the goose.']), q(['PC-Beta', 'We attack the old goose.'])].reduce<ExtrasOutput>((e, quote) => removeEntry({ ...e, quotes: [quote] }, 'quotes', 0, at(1)), { quotes: [], jests: [], gore: [] })
    const jests = removeEntry(removeEntry({ ...gone, jests: ['PC-Alpha throws a goose off the bridge.', 'PC-Alpha steals the silver spoon from the baron.'] }, 'jests', 0, at(1)), 'jests', 0, at(1))
    const others: ExtrasOutput = { quotes: [q(['PC-Beta', 'I attack the mill.']), q(['PC-Beta', 'We attack the old mill.'])], jests: ['PC-Alpha throws a torch off the bridge.', 'PC-Alpha steals the silver ring from the baron.'], gore: [] }
    expect(shown(withoutRemoved(others, decisionsIn(jests)))).toEqual(others)
    expect(removedTurns([{ text: 'I attack the mill.' }, { text: 'We attack the old mill.' }], decisionsIn(jests)).size).toBe(0)
  })
  it('opens a file changed by hand', () => {
    for (const removed of [{}, 'x', [null, 5, { list: 'quotes', entry: 'x' }, { list: 'jests', entry: {} }, { list: 'spells', entry: 'x' }, { list: 'quotes', entry: { speaker: 'DM', line: 'No.', exchange: 'x' } }]]) {
      const extras = { ...EXTRAS, removed } as unknown as ExtrasOutput
      expect(removedFrom(extras)).toEqual([])
      expect(shown(withoutRemoved(extras, decisionsIn(extras)))).toEqual(shown(EXTRAS))
      expect(shown(readyToShare({ chronicle: 'x', extras, condensed: null }, { playerNames: false, transcript: '' }).extras!).jests).toEqual(EXTRAS.jests)
    }
  })
  it('takes one out as a repeat only from its own list, when another still has its lines', () => {
    const both: ExtrasOutput = { quotes: [HAT], jests: ['The hat talk.'], gore: [], exchanges: { 'The hat talk.': HAT.exchange! } }
    const next = withoutRemoved(both, decisionsIn(removeEntry(both, 'quotes', 0, at(1))))
    expect(shown(next)).toEqual({ quotes: [], jests: ['The hat talk.'], gore: [] })
  })
  it('knows a jest without lines by what it tells', () => {
    const next = removeEntry(EXTRAS, 'jests', 1, at(1))
    expect(withoutRemoved({ quotes: [], jests: ['They sold the same cart twice.', 'The bard forgets the song.'], gore: [] }, decisionsIn(next)).jests).toEqual(['The bard forgets the song.'])
  })
})

describe('where a removed moment was said', () => {
  const turns = ['The bridge is out.', 'I would like to offer the goose my second best hat.', 'It is not a hat goose.', 'Everyone is a hat goose with the right hat.', 'It hisses.', ...Array.from({ length: 20 }, (_, i) => `Night ${i} passes without any goose.`), 'It is not a hat goose.'].map((text) => ({ text }))
  it('is found where somebody went on talking after a line of it', () => {
    const longer = turns.map((t, i) => (i === 1 || i === 3 ? { text: `${t.text} ${Array.from({ length: 40 }, (_, n) => `word${n}`).join(' ')}` } : t))
    expect([...removedTurns(longer, decisionsIn(removeEntry(EXTRAS, 'quotes', 0, at(1))))]).toEqual([1, 2, 3])
  })
  it('is found by its lines, once', () => {
    expect([...removedTurns(turns, decisionsIn(removeEntry(EXTRAS, 'quotes', 0, at(1))))]).toEqual([1, 2, 3])
    expect(removedTurns(turns, decisionsIn(removeEntry(EXTRAS, 'quotes', 1, at(1)))).size).toBe(0)
    expect(removedTurns(turns, decisionsIn(EXTRAS)).size).toBe(0)
  })
})

describe('what is shown and saved', () => {
  it('never has a removed entry, and names no player in the ones kept to bring back', () => {
    const transcript = '[PC-Beta (Player 1)] You cannot butter both sides of a philosophy.\n[DM] The goose can and it does so slowly.'
    const own = { ...EXTRAS, quotes: [q(['PC-Beta (Player 1)', 'I refuse to pay a toll to poultry.'])] }
    const session = { chronicle: 'They walked.', extras: removeEntry(removeEntry(own, 'quotes', 0, at(1)), 'jests', 0, at(2)), condensed: null }
    const shared = readyToShare(session, { playerNames: false, transcript })
    expect(removedFrom(shared.extras).map((r) => (r.list === 'quotes' ? r.entry.speaker : r.entry))).toEqual(['PC-Beta', JEST])
    expect(buildMarkdown({ campaign: 'Harbour Run', sessionNumber: 1, ...shared })).not.toMatch(/poultry|bread|philosophy/)
  })
})
