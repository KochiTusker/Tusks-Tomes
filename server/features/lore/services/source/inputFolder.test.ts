import { describe, expect, it } from 'vitest'
import { inputFolderName, migrateLegacyVaultConfig, sanitizeInputFolder } from './inputFolder'

describe('migrateLegacyVaultConfig', () => {
  it('carries a vault that was switched on across as the Input folder', () => {
    expect(
      migrateLegacyVaultConfig({ enabled: true, vaultPath: '/notes/Vault-Alpha', modeB: true, useClaudeMdContext: true }),
    ).toEqual({ path: '/notes/Vault-Alpha', name: 'Vault-Alpha', readAt: '' })
  })

  it('leaves the Input folder unset when the vault was off, so the Output folder is read as before', () => {
    expect(migrateLegacyVaultConfig({ enabled: false, vaultPath: '/notes/Vault-Alpha' }).path).toBe('')
    expect(migrateLegacyVaultConfig({ enabled: true, vaultPath: '' }).path).toBe('')
  })

  it('reads nothing sensible as an unset folder, never an error', () => {
    for (const junk of [null, undefined, 'x', 3, [], {}]) {
      expect(migrateLegacyVaultConfig(junk)).toEqual({ path: '', name: '', readAt: '' })
    }
  })
})

describe('sanitizeInputFolder', () => {
  it('ignores the retired modeB and useClaudeMdContext fields an older file holds', () => {
    expect(
      sanitizeInputFolder({ path: '/a/Vault-Beta', name: 'Vault-Beta', modeB: true, useClaudeMdContext: true, readAt: 'x' }),
    ).toEqual({ path: '/a/Vault-Beta', name: 'Vault-Beta', readAt: 'x' })
  })

  it('keeps the name it was given, and falls back to the last part of the path', () => {
    expect(sanitizeInputFolder({ path: '/a/b/Vault-Beta', name: 'Shown' }).name).toBe('Shown')
    expect(sanitizeInputFolder({ path: '/a/b/Vault-Beta' }).name).toBe('Vault-Beta')
  })

  it('drops a field of the wrong type', () => {
    expect(sanitizeInputFolder({ path: 4, name: {}, modeB: 'yes', readAt: 1 })).toEqual({
      path: '',
      name: '',
      readAt: '',
    })
  })

  it('keeps a non-empty mountSeen string and omits it otherwise', () => {
    expect(sanitizeInputFolder({ path: '/a/Vault-Beta', mountSeen: '  D:/Campaign/Vault  ' })).toEqual({
      path: '/a/Vault-Beta',
      name: 'Vault-Beta',
      readAt: '',
      mountSeen: 'D:/Campaign/Vault',
    })
    expect(sanitizeInputFolder({ path: '/a/Vault-Beta', mountSeen: '   ' })).not.toHaveProperty('mountSeen')
    expect(sanitizeInputFolder({ path: '/a/Vault-Beta', mountSeen: 42 })).not.toHaveProperty('mountSeen')
  })
})

describe('inputFolderName', () => {
  it('is the folder a path ends in, and empty for none', () => {
    expect(inputFolderName('/a/b/Vault-Gamma')).toBe('Vault-Gamma')
    expect(inputFolderName('')).toBe('')
  })
})
