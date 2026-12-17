import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canOpenFolderWindow } from './folderDialog.js'

describe('canOpenFolderWindow', () => {
  it('is always yes on Windows and macOS', () => {
    expect(canOpenFolderWindow('win32', {})).toBe(true)
    expect(canOpenFolderWindow('darwin', {})).toBe(true)
  })

  it('on Linux, needs a display (a container or cloud host has none)', () => {
    expect(canOpenFolderWindow('linux', {})).toBe(false)
    expect(canOpenFolderWindow('linux', { DISPLAY: ' ' })).toBe(false)
    expect(canOpenFolderWindow('linux', { DISPLAY: ':0' })).toBe(true)
    expect(canOpenFolderWindow('linux', { WAYLAND_DISPLAY: 'wayland-0' })).toBe(true)
  })
})

// Windows can't be run here, so the C# that drives the Explorer folder window
// is checked as text: a member line missing its semicolon makes Add-Type fail,
// and the script then falls back to the small tree window without a word.
describe('the Windows folder window script', () => {
  it('declares every COM interface member with a closing semicolon', () => {
    const source = readFileSync(new URL('./folderDialog.ts', import.meta.url), 'utf8')
    const csharp = source.slice(source.indexOf('@"'), source.indexOf('"@'))
    const interfaces = [...csharp.matchAll(/interface \w+ \{([^}]*)\}/g)].map((m) => m[1])
    expect(interfaces).toHaveLength(2)
    for (const body of interfaces) {
      for (const line of body.split('\n').map((l) => l.trim()).filter(Boolean)) {
        expect(line.endsWith(';'), line).toBe(true)
      }
    }
  })

  it('sends the chosen path back as UTF-8', () => {
    const source = readFileSync(new URL('./folderDialog.ts', import.meta.url), 'utf8')
    expect(source).toContain('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8')
  })
})
