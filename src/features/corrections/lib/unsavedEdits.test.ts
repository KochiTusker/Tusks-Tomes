// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { rowsAfterSave, unsavedEdits, withChangesElsewhere } from './unsavedEdits'

describe('unsavedEdits', () => {
  it('gives edits back only while the saved list is the one they were made on', () => {
    const edits = unsavedEdits<string[]>()
    expect(edits.bringBack(['a'])).toBeNull()
    edits.keep(['a'], ['a', 'b'])
    expect(edits.bringBack(['a'])).toEqual({ doc: ['a', 'b'] })
    expect(edits.bringBack(['a', 'from another tab'])).toBe('changed elsewhere')
    expect(edits.bringBack(['a'])).toBeNull()
  })

  it('has nothing left once dropped', () => {
    const edits = unsavedEdits<string[]>()
    edits.keep([], ['a'])
    edits.drop()
    expect(edits.bringBack([])).toBeNull()
  })
})

it('puts unfinished rows back between the saved ones, and drops blank rows', () => {
  const rows = ['half', 'one ', '', 'two ']
  const is = { ready: (r: string) => r.endsWith(' '), begun: (r: string) => r !== '' }
  expect(rowsAfterSave(rows, ['one', 'two'], is)).toEqual(['half', 'one', 'two'])
})

describe('withChangesElsewhere', () => {
  const row = (from: string, to = from) => ({ from, to })
  const merge = (base: string[][], mine: string[][], now: string[][]) => {
    const rows = (list: string[][]) => list.map(([from, to]) => row(from, to))
    return withChangesElsewhere(rows(base), rows(mine), rows(now), (r) => r.from, (r) => !!r.to).map((r) => `${r.from}>${r.to}`)
  }

  it('keeps what each window added', () => {
    expect(merge([['a', '1']], [['a', '1'], ['b', '2']], [['a', '1'], ['c', '3']])).toEqual(['a>1', 'b>2', 'c>3'])
  })

  it('takes a change or a removal made in the other window to a row left alone here', () => {
    expect(merge([['a', '1'], ['b', '2']], [['a', '1'], ['b', '2'], ['d', '4']], [['a', '9']])).toEqual(['a>9', 'd>4'])
  })

  it('keeps a removal and a rename made here', () => {
    expect(merge([['a', '1'], ['b', '2']], [['z', '1']], [['a', '1'], ['b', '2'], ['c', '3']])).toEqual(['z>1', 'c>3'])
  })

  it('keeps this window\'s row where both changed the same one', () => {
    expect(merge([['a', '1']], [['a', '2']], [['a', '3']])).toEqual(['a>2'])
  })

  it('an unfinished row here does not push out the finished one saved there', () => {
    expect(merge([], [['a', '']], [['a', '3']])).toEqual(['a>', 'a>3'])
  })

  it('takes a removal of one of two rows with the same name', () => {
    expect(merge([['a', '1'], ['a', '2']], [['a', '1'], ['a', '2'], ['b', '3']], [['a', '1']])).toEqual(['a>1', 'b>3'])
  })
})
