// The Folders card asks for the Input folder's status on every load. A big
// vault read through a slow mount can take a minute to count, so the answer
// must name the folder at once and let the count follow.
import { afterEach, describe, expect, it, vi } from 'vitest'

const walk = vi.hoisted(() => ({ release: () => {}, notes: 3, last: null as unknown }))

vi.mock('./inputFolder.js', () => ({
  readInputFolder: async () => ({ path: '/vaults/Vault-Alpha', name: 'Vault-Alpha', readAt: '' }),
  mountNotInUse: async () => null,
  resolveInputSource: async () => ({ kind: 'obsidian-vault', path: '/vaults/Vault-Alpha', excludeDirs: [] }),
}))
vi.mock('./lastRead.js', () => ({ readLastRead: async () => walk.last, keepLastRead: async () => {} }))
vi.mock('../../../../platform/campaigns.js', () => ({ readCampaignList: async () => ({ currentId: null }) }))
vi.mock('../obsidian/vaultAdapter.js', () => ({
  async *walkVaultNotes() {
    await new Promise<void>((resolve) => { walk.release = resolve })
    for (let i = 0; i < walk.notes; i++) yield { absPath: process.execPath, relPath: `Note-${i}.md` }
  },
}))
vi.mock('../obsidian/vaultMapStore.js', () => ({ readStoredVaultMap: async () => null }))
vi.mock('../../../../platform/loreRoot.js', () => ({ resolveLoreRoot: async () => ({ root: '/lore' }) }))
vi.mock('./outputOverlap.js', () => ({ outputInsideInput: async () => false, outputLabelInsideInput: () => false }))

const { describeInputFolder, forgetInputStatusCache } = await import('./inputStatus.js')

afterEach(() => {
  walk.release()
  forgetInputStatusCache()
})

describe('describeInputFolder on a folder that is slow to count', () => {
  it('names the folder without waiting for the count, then gives the count once it is done', async () => {
    const first = await describeInputFolder({ countWaitMs: 20 })
    expect(first).toMatchObject({ set: true, path: '/vaults/Vault-Alpha', kind: 'obsidian-vault', count: null, counting: true })

    // Asking again while the walk runs shares it rather than starting another.
    expect(await describeInputFolder({ countWaitMs: 20 })).toMatchObject({ count: null, counting: true })

    walk.release()
    await vi.waitFor(async () => {
      expect(await describeInputFolder({ countWaitMs: 20 })).toMatchObject({ count: 3, counting: false })
    })
  })

  it('answers with the count straight away when the walk finishes in time', async () => {
    const answer = describeInputFolder({ countWaitMs: 5_000 })
    setTimeout(() => walk.release(), 10)
    expect(await answer).toMatchObject({ count: 3, counting: false })
  })

  it('takes a slow folder whose drive is back for found, whatever its empty place showed', async () => {
    walk.last = { notes: { 'Note-0.md': { size: 1, modifiedMs: 1 } }, sameFolder: true, excludeDirs: [] }
    walk.notes = 0
    const empty = describeInputFolder({ countWaitMs: 5_000 })
    setTimeout(() => walk.release(), 10)
    expect(await empty).toMatchObject({ missing: true })
    walk.notes = 3
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000)
    expect(await describeInputFolder({ countWaitMs: 20 })).toMatchObject({ missing: false, counting: true })
    vi.restoreAllMocks()
    walk.last = null
  })
})
