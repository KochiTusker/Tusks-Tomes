import { describe, expect, it } from 'vitest'
import { cleanFolder, folderProblem, startLineWith } from './startLine'

const LINE = 'docker compose up'
const NONE = { copyFolder: '', notesFolder: '', outputFolder: '', savedFolder: '' }

describe('the line that starts Tomes with folders', () => {
  it('takes an address the way Windows copies it', () => {
    expect(cleanFolder(' "D:\\My Drive\\Tomes" ')).toBe('D:\\My Drive\\Tomes')
    expect(folderProblem('D:\\My Drive\\Tomes', true)).toBeNull()
    expect(folderProblem('My Drive', true)).toMatch(/full address/)
    expect(folderProblem('~/Tomes', false)).toMatch(/full address/)
    for (const hidden of ['\n', '\r', '\u001b', '\u007f', '\u009b', '\u2028', '\u202e', '\u2066', '\u200b', '\u061c', '\ufeff']) {
      expect(folderProblem(`/a${hidden}b`, false)).toMatch(/hidden character/)
      expect(folderProblem(`D:\\a${hidden}b`, true)).toMatch(/hidden character/)
    }
    expect(folderProblem('/a/Zoë’s 竜 & co 👩‍🚀', false)).toBeNull()
  })

  it('writes no line with a hidden character, whoever chose the folder', () => {
    for (const folder of ['copyFolder', 'notesFolder', 'outputFolder', 'savedFolder'])
      for (const windows of [true, false]) expect(startLineWith(LINE, { ...NONE, [folder]: '/a\u007fb' }, { windows, port: '5180' })).toBeNull()
  })

  it('names every folder in PowerShell, so one from an earlier line never lingers', () => {
    expect(startLineWith(LINE, { ...NONE, copyFolder: "D:\\Zuri's\\$Tomes" }, { windows: true, port: '5180' })).toBe(
      "$env:TOMES_COPY_DIR='D:\\Zuri''s\\$Tomes'; $env:TOMES_OBSIDIAN_VAULT=''; $env:TOMES_LORE_DIR=''; $env:TOMES_SAVED_DIR=''; docker compose up",
    )
  })

  it('keeps a port that was chosen', () => {
    expect(startLineWith(LINE, NONE, { windows: false, port: '5999' })).toBe("TOMES_PORT='5999' docker compose up")
  })
})
