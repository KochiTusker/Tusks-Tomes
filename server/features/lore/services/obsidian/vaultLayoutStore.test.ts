import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readUserVaultLayout, readVaultLayout, writeVaultLayout } from './vaultLayoutStore.js'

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

describe('a layout the user wrote in their Input folder', () => {
  it('wins over the lore folder layout, with no builtAt tie', async () => {
    const { readVaultLayoutFor } = await import('./vaultMapStore.js')
    const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-store-own-'))
    try {
      expect(await readVaultLayoutFor(vault)).toBeNull() // no map, no own file
      const own = { version: 1, roles: { Sessions: 'session-log' } }
      await fs.writeFile(path.join(vault, '.tusks-vault-layout.json'), JSON.stringify(own))
      const read = await readVaultLayoutFor(vault)
      expect(read?.roles).toEqual({ Sessions: 'session-log' })
      // Read only: the user's file is left exactly as written.
      expect(JSON.parse(await fs.readFile(path.join(vault, '.tusks-vault-layout.json'), 'utf8'))).toEqual(own)
    } finally {
      await fs.rm(vault, { recursive: true, force: true })
    }
  })
})

describe('readUserVaultLayout', () => {
  const OWN = { version: 1, roles: { Sessions: 'session-log' } }

  it('honours a layout with no builtAt at the top of an Input folder that is not the lore folder', async () => {
    const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'layout-user-vault-'))
    try {
      await fs.writeFile(path.join(vault, '.tusks-vault-layout.json'), JSON.stringify(OWN))
      expect((await readUserVaultLayout(vault))?.roles).toEqual({ Sessions: 'session-log' })
      // A stamped file elsewhere is only the user's own to read when it is not the lore folder's.
      await fs.writeFile(path.join(vault, '.tusks-vault-layout.json'), JSON.stringify({ ...LAYOUT }))
      expect((await readUserVaultLayout(vault))?.roles).toEqual({ Drafts: 'exclude' })
    } finally {
      await fs.rm(vault, { recursive: true, force: true })
    }
  })

  it('leaves a layout Tomes stamped to the builtAt check when the Input folder is the lore folder', async () => {
    await fs.writeFile(path.join(LORE, '.tusks-vault-layout.json'), JSON.stringify(LAYOUT))
    expect(await readUserVaultLayout(LORE)).toBeNull()
  })

  it('still honours an unstamped layout when the Input folder is the lore folder', async () => {
    await fs.writeFile(path.join(LORE, '.tusks-vault-layout.json'), JSON.stringify(OWN))
    expect((await readUserVaultLayout(LORE))?.roles).toEqual({ Sessions: 'session-log' })
  })
})
