import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mockSpawn, resetSpawnMock, spawnCalls, whenCommand } from '../../../testing/spawnMock.js'

vi.mock('node:child_process', () => mockSpawn())
beforeEach(() => {
  resetSpawnMock()
  vi.resetModules()
})

const list = JSON.stringify({
  models: [
    { slug: 'model-b', visibility: 'list' },
    { slug: 'model-a', visibility: 'list' },
    { slug: 'inner-model', visibility: 'hide' },
    { slug: 'bad name; rm', visibility: 'list' },
  ],
})

describe('codexModels', () => {
  it("keeps the names Codex shows, in Codex's order, and no name unsafe on a command line", async () => {
    const { codexModelsFrom } = await import('./codexModels.js')
    expect(codexModelsFrom(list)).toEqual(['model-b', 'model-a'])
  })

  it.each(['', 'not json', '{}', '{"models":[]}', 'null'])('knows nothing from %j', async (out) => {
    const { codexModelsFrom } = await import('./codexModels.js')
    expect(codexModelsFrom(out)).toBeNull()
  })

  it('asks once, and again when told to', async () => {
    whenCommand('codex', () => ({ code: 0, stdout: list }))
    const { codexModels, knownCodexModels } = await import('./codexModels.js')
    expect(knownCodexModels()).toBeNull()
    await codexModels()
    await codexModels()
    expect(spawnCalls().map((c) => c.args)).toEqual([['debug', 'models']])
    expect(knownCodexModels()?.models).toEqual(['model-b', 'model-a'])
    await codexModels(true)
    expect(spawnCalls()).toHaveLength(2)
  })

  it('keeps a good list through one failed answer', async () => {
    whenCommand('codex', () => ({ code: 0, stdout: list }))
    const { codexModels } = await import('./codexModels.js')
    await codexModels()
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
    try {
      whenCommand('codex', () => ({ code: 1 }))
      expect((await codexModels())?.models).toEqual(['model-b', 'model-a'])
      expect(spawnCalls()).toHaveLength(2)
    } finally {
      now.mockRestore()
    }
  })

  it('forgets an old list when Codex can no longer give one', async () => {
    whenCommand('codex', () => ({ code: 0, stdout: list }))
    const { codexModels, knownCodexModels } = await import('./codexModels.js')
    await codexModels()
    whenCommand('codex', () => ({ code: 1 }))
    expect(await codexModels(true)).toBeNull()
    expect(knownCodexModels()).toBeNull()
  })

  // Codex cannot say that it failed to fetch the plan's list: it prints the one
  // it was built with. The list it last fetched is in its folder.
  it("is the plan's own list only when it is the one Codex fetched", async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'tt-codex-models-'))
    await fs.mkdir(path.join(home, '.codex'))
    const homedir = vi.spyOn(os, 'homedir').mockReturnValue(home)
    try {
      whenCommand('codex', () => ({ code: 0, stdout: list }))
      const { codexModels } = await import('./codexModels.js')
      expect((await codexModels())?.plansOwn).toBe(false)
      await fs.writeFile(path.join(home, '.codex', 'models_cache.json'), list)
      expect((await codexModels(true))?.plansOwn).toBe(true)
      await fs.writeFile(path.join(home, '.codex', 'models_cache.json'), list.replace('model-a', 'plan-only'))
      expect((await codexModels(true))?.plansOwn).toBe(false)
    } finally {
      homedir.mockRestore()
      await fs.rm(home, { recursive: true, force: true })
    }
  })
})
