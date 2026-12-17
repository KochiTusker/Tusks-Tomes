import { describe, expect, it } from 'vitest'
import { copyFolderName, isCopyablePath } from './browserFolder.js'

describe('isCopyablePath', () => {
  it('takes Markdown notes at any depth', () => {
    expect(isCopyablePath('Note.md')).toBe(true)
    expect(isCopyablePath('NPCs/Ser Alric.md')).toBe(true)
    expect(isCopyablePath('A/B/C.MD')).toBe(true)
  })

  it('refuses anything that is not a note', () => {
    expect(isCopyablePath('')).toBe(false)
    expect(isCopyablePath('map.png')).toBe(false)
    expect(isCopyablePath('notes.txt')).toBe(false)
  })

  it('refuses hidden files and folders', () => {
    expect(isCopyablePath('.obsidian/workspace.md')).toBe(false)
    expect(isCopyablePath('NPCs/.draft.md')).toBe(false)
    expect(isCopyablePath('.trash/Old.md')).toBe(false)
  })

  it('refuses every way out of the copy', () => {
    for (const p of ['../x.md', 'a/../../x.md', '/abs.md', 'a//b.md', 'a\\b.md', 'C:x.md', 'a/./b.md', 'a\0.md']) {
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
