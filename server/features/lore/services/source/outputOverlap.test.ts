import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { caseInsensitiveFolders, outputInsideInput, outputLabelInsideInput, sameOrInside } from './outputOverlap'

describe('sameOrInside', () => {
  it('counts the same folder and a folder inside it, not a sibling or a longer name', () => {
    expect(sameOrInside('/a/Input', '/a/Input', false)).toBe(true)
    expect(sameOrInside('/a/Input/Output', '/a/Input', false)).toBe(true)
    expect(sameOrInside('/a/Input2', '/a/Input', false)).toBe(false)
    expect(sameOrInside('/a', '/a/Input', false)).toBe(false)
  })

  it('ignores case only where the file system does', () => {
    expect(sameOrInside('/a/INPUT/out', '/a/input', true)).toBe(true)
    expect(sameOrInside('/a/INPUT/out', '/a/input', false)).toBe(false)
  })
})

describe('caseInsensitiveFolders', () => {
  it('is true on Windows and macOS only', () => {
    expect(caseInsensitiveFolders('win32')).toBe(true)
    expect(caseInsensitiveFolders('darwin')).toBe(true)
    expect(caseInsensitiveFolders('linux')).toBe(false)
  })
})

describe('outputInsideInput', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'tt-overlap-'))
    mkdirSync(path.join(root, 'Vault-Alpha', 'Chronicles'), { recursive: true })
    mkdirSync(path.join(root, 'Elsewhere'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('is true when Output is Input, or inside it', async () => {
    const input = path.join(root, 'Vault-Alpha')
    expect(await outputInsideInput(input, input)).toBe(true)
    expect(await outputInsideInput(path.join(input, 'Chronicles'), input)).toBe(true)
  })

  it('is false for a folder elsewhere, and for a parent of the Input folder', async () => {
    const input = path.join(root, 'Vault-Alpha')
    expect(await outputInsideInput(path.join(root, 'Elsewhere'), input)).toBe(false)
    expect(await outputInsideInput(root, input)).toBe(false)
  })

  it('compares real paths, so a link into the Input folder counts', async () => {
    const input = path.join(root, 'Vault-Alpha')
    const link = path.join(root, 'Elsewhere', 'Shortcut')
    try {
      symlinkSync(path.join(input, 'Chronicles'), link, 'dir')
    } catch {
      return // a system that will not make links has nothing to compare
    }
    expect(await outputInsideInput(link, input)).toBe(true)
  })

  it('ignores case on Windows and macOS, and not elsewhere', async () => {
    // Folders that do not exist, so the names are compared as typed: a real
    // folder on a case-ignoring disk would resolve to its one true casing.
    const input = path.join(root, 'Not-Made')
    const shouted = path.join(root, 'NOT-MADE', 'Chronicles')
    expect(await outputInsideInput(shouted, input, 'win32')).toBe(true)
    expect(await outputInsideInput(shouted, input, 'darwin')).toBe(true)
    expect(await outputInsideInput(shouted, input, 'linux')).toBe(false)
  })

  it('is false when either folder is not set', async () => {
    expect(await outputInsideInput('', '/a')).toBe(false)
    expect(await outputInsideInput('/a', '')).toBe(false)
    expect(await outputInsideInput(null, undefined)).toBe(false)
  })
})

describe('outputLabelInsideInput', () => {
  it('detects overlap across Windows host labels even when running on Linux', () => {
    expect(outputLabelInsideInput('D:\\Campaign\\Vault\\Tusks-Lore', 'D:\\Campaign\\Vault', 'linux')).toBe(true)
    expect(outputLabelInsideInput('d:/campaign/vault/tusks-lore', 'D:\\Campaign\\Vault\\', 'linux')).toBe(true)
    expect(outputLabelInsideInput('D:\\Campaign\\Vault', 'D:\\Campaign\\Vault', 'linux')).toBe(true)
    expect(outputLabelInsideInput('D:\\Campaign\\Vault2', 'D:\\Campaign\\Vault', 'linux')).toBe(false)
    expect(outputLabelInsideInput('D:\\Campaign', 'D:\\Campaign\\Vault', 'linux')).toBe(false)
    expect(outputLabelInsideInput('D:\\Tusks-Lore', 'E:\\Tusks-Lore', 'linux')).toBe(false)
    expect(outputLabelInsideInput('D:\\Tusks-Lore', 'D:\\', 'linux')).toBe(true)
  })

  it('detects overlap across Windows UNC host labels regardless of slash style', () => {
    expect(outputLabelInsideInput('//server/share/Vault/Tusks-Lore', '\\\\server\\share\\Vault', 'linux')).toBe(true)
    expect(outputLabelInsideInput('\\\\server\\share\\Other', '\\\\server\\share\\Vault', 'linux')).toBe(false)
  })

  it('detects overlap across POSIX host labels and respects platform case sensitivity', () => {
    expect(outputLabelInsideInput('/vaults/Vault-Alpha/Tusks-Lore', '/vaults/Vault-Alpha', 'linux')).toBe(true)
    expect(outputLabelInsideInput('/vaults/Vault-Alpha', '/vaults/Vault-Alpha/', 'linux')).toBe(true)
    expect(outputLabelInsideInput('/vaults/Vault-Alpha2', '/vaults/Vault-Alpha', 'linux')).toBe(false)
    expect(outputLabelInsideInput('/vaults/VAULT-ALPHA/Tusks-Lore', '/vaults/vault-alpha', 'darwin')).toBe(true)
    expect(outputLabelInsideInput('/vaults/VAULT-ALPHA/Tusks-Lore', '/vaults/vault-alpha', 'linux')).toBe(false)
  })

  it('handles relative compose fallback labels without touching cwd', () => {
    expect(outputLabelInsideInput('./data/Tusks-Lore', './data', 'linux')).toBe(true)
    expect(outputLabelInsideInput('./data/Tusks-Lore', './data/obsidian-vault', 'linux')).toBe(false)
    expect(outputLabelInsideInput('./Tusks-Lore', '.', 'linux')).toBe(true)
    expect(outputLabelInsideInput('../Other', '.', 'linux')).toBe(false)
    expect(outputLabelInsideInput('./data2/Tusks-Lore', './data', 'linux')).toBe(false)
  })

  it('returns false when either label is empty or styles do not match', () => {
    expect(outputLabelInsideInput('', '/vaults/Vault-Alpha', 'linux')).toBe(false)
    expect(outputLabelInsideInput('/vaults/Vault-Alpha', '', 'linux')).toBe(false)
    expect(outputLabelInsideInput(null, undefined, 'linux')).toBe(false)
    expect(outputLabelInsideInput('D:\\Campaign\\Tusks-Lore', '/tomes/obsidian-vault', 'linux')).toBe(false)
    expect(outputLabelInsideInput('D:\\Campaign\\Tusks-Lore', './data', 'linux')).toBe(false)
  })
})
