import { describe, expect, it } from 'vitest'
import { changesText, compareNotes, differentFolderText, type NotesListing } from './notesChanges'

const listing = (...notes: Array<[path: string, size: number, modifiedMs?: number]>): NotesListing =>
  Object.fromEntries(notes.map(([path, size, modifiedMs = 1000]) => [path, { size, modifiedMs }]))
const many = (n: number, size: (i: number) => number, folder = ''): NotesListing =>
  listing(...Array.from({ length: n }, (_, i): [string, number] => [`${folder}Session ${i}.md`, size(i)]))

describe('compareNotes', () => {
  it('counts what was added, changed and removed in the same folder', () => {
    const now = listing(['A.md', 10], ['B.md', 10, 2000], ['New.md', 5])
    const changes = compareNotes(listing(['A.md', 10], ['B.md', 10], ['Gone.md', 7]), now, true)
    expect(changes).toMatchObject({ added: 1, changed: 1, removed: 1, before: 3, now: 3, different: false })
    expect(changesText(changes)).toBe('1 added, 1 changed, 1 removed')
    expect(changesText(compareNotes(now, now, true))).toBeNull()
  })

  it('knows a folder that moved, whatever the copy did to the dates or the subfolders', () => {
    const copied = Object.fromEntries(Object.entries(many(20, (i) => 100 + i, 'Old/')).map(([p, n]) => [p.replace('Old/', 'New/'), { ...n, modifiedMs: 9 }]))
    expect(compareNotes(many(20, (i) => 100 + i, 'Old/'), copied, false)).toMatchObject({ kept: 20, different: false })
    expect(compareNotes(many(20, (i) => 100 + i), many(20, (i) => 100 + i), false)).toMatchObject({ changed: 0, different: false })
  })

  it('asks about another campaign that uses the same note names', () => {
    const changes = compareNotes(many(20, (i) => 100 + i), many(20, (i) => 900 + i), false)
    expect(changes).toMatchObject({ kept: 0, different: true })
    expect(differentFolderText(changes, 'Campaign-Alpha')).toBe(
      'This folder looks very different from the notes you had for Campaign-Alpha: none of the 20 are in it. Is it the right one?',
    )
  })

  it('never asks about edits in the same folder, only when most of it went', () => {
    const before = many(20, (i) => 100 + i)
    expect(compareNotes(before, many(20, (i) => 500 + i), true)).toMatchObject({ changed: 20, different: false })
    const rest = compareNotes(before, many(4, (i) => 100 + i), true)
    expect(rest).toMatchObject({ removed: 16, different: true })
    expect(differentFolderText(rest)).toContain('only 4 of 20 notes Tomes last read are still here')
  })

  it('does not ask over a handful of notes', () => {
    expect(compareNotes(many(4, () => 1), many(300, () => 2), false).different).toBe(false)
  })

  it('reads an accented name the same however the computer wrote it', () => {
    const named = (form: 'NFC' | 'NFD') => listing(...Array.from({ length: 8 }, (_, i): [string, number] => [`Élan ${i}.md`.normalize(form), i]))
    expect(compareNotes(named('NFC'), named('NFD'), false)).toMatchObject({ kept: 8, added: 0, different: false })
  })

  it('takes a note held without its listed size as the one at its path', () => {
    expect(compareNotes(many(20, () => -1), many(20, (i) => i), false).different).toBe(false)
  })
})
