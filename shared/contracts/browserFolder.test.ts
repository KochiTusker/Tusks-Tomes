import { describe, expect, it } from 'vitest'
import { copyFolderName, isBinaryCopyPath, isCopyablePath } from './browserFolder.js'

describe('isCopyablePath', () => {
  it('takes Markdown notes at any depth', () => {
    expect(isCopyablePath('Note.md')).toBe(true)
    expect(isCopyablePath('NPCs/Ser Alric.md')).toBe(true)
    expect(isCopyablePath('A/B/C.MD')).toBe(true)
  })

  it('takes the other documents the reader takes, so a plain folder works', () => {
    expect(isCopyablePath('Notes.txt')).toBe(true)
    expect(isCopyablePath('Sessions/Session 01.DOCX')).toBe(true)
    expect(isCopyablePath('Handouts/Map key.pdf')).toBe(true)
  })

  it('refuses anything the reader does not take', () => {
    expect(isCopyablePath('')).toBe(false)
    expect(isCopyablePath('map.png')).toBe(false)
    expect(isCopyablePath('sheet.xlsx')).toBe(false)
    expect(isCopyablePath('notes.txt.exe')).toBe(false)
  })

  it('sends a pdf and a docx as bytes, the rest as text', () => {
    expect(isBinaryCopyPath('a.pdf')).toBe(true)
    expect(isBinaryCopyPath('a/b.DOCX')).toBe(true)
    expect(isBinaryCopyPath('a.md')).toBe(false)
    expect(isBinaryCopyPath('a.txt')).toBe(false)
  })

  it('refuses hidden files and folders', () => {
    expect(isCopyablePath('.obsidian/workspace.md')).toBe(false)
    expect(isCopyablePath('NPCs/.draft.md')).toBe(false)
    expect(isCopyablePath('.trash/Old.md')).toBe(false)
  })

  it('refuses every way out of the copy', () => {
    for (const p of ['../x.md', 'a/../../x.md', '/abs.md', 'a//b.md', 'a\\b.md', 'C:x.md', 'a/./b.md', 'a\0.md', '../x.docx', 'a/../b.pdf']) {
      expect(isCopyablePath(p), p).toBe(false)
    }
  })
})

describe('copyFolderName', () => {
  it('keeps a plain name and strips the rest', () => {
    expect(copyFolderName('Campaign Vault')).toBe('Campaign Vault')
    expect(copyFolderName('../../etc')).toBe('etc')
    expect(copyFolderName('D&D: Vault/1')).toBe('DD Vault1')
  })

  it('never answers empty or hidden', () => {
    expect(copyFolderName('')).toBe('Vault')
    expect(copyFolderName('...')).toBe('Vault')
    expect(copyFolderName('.obsidian')).toBe('obsidian')
  })
})
