import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readVaultLayout, writeVaultLayout } from './vaultLayoutStore.js'

// The layout file's own store. The route tests cover it end to end; these pin
// the edges a route can't easily reach.

let LORE: string
const saved = process.env.TUSKS_LORE_DIR
const LAYOUT = { version: 1 as const, writtenBy: 'tusks-tomes', builtAt: 'now', roles: { Drafts: 'exclude' as const } }

beforeEach(async () => {
  LORE = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-store-'))
  await fs.writeFile(path.join(LORE, 'tusks-lore.json'), '{"version":1}')
  process.env.TUSKS_LORE_DIR = LORE
})

afterEach(async () => {
  if (saved === undefined) delete process.env.TUSKS_LORE_DIR
  else process.env.TUSKS_LORE_DIR = saved
  await fs.rm(LORE, { recursive: true, force: true })
})

describe('vaultLayoutStore', () => {
  it('refuses to write when the vault path cannot be resolved', async () => {
    const result = await writeVaultLayout(path.join(LORE, 'no-such-vault'), LAYOUT)
    expect(result).toEqual({ written: false, reason: 'lore-folder-in-vault' })
    expect(await fs.readdir(LORE)).toEqual(['tusks-lore.json'])
  })

  it('writes beside the marker and reads the same layout back', async () => {
    const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-store-vault-'))
    try {
      expect((await writeVaultLayout(vault, LAYOUT)).written).toBe(true)
      expect(await readVaultLayout()).toEqual(LAYOUT)
    } finally {
      await fs.rm(vault, { recursive: true, force: true })
    }
  })
})
