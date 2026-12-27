/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultMapStatus, VaultStructure } from '@shared/contracts/vaultMap'
import type { KBDocument } from '@shared/engine/lore/kbDocument'

const { generate, refreshLoreDocuments, forgetAliasIndex } = vi.hoisted(() => ({
  generate: vi.fn(),
  refreshLoreDocuments: vi.fn(async () => undefined),
  forgetAliasIndex: vi.fn(),
}))
vi.mock('@shared/engine/lore/aliasIndexClient', () => ({ forgetAliasIndex }))
vi.mock('@shared/engine/pipeline/chosenAi', () => ({
  chosenAi: async () => ({ provider: { generate }, model: 'pro-model', isLocal: false }),
}))
vi.mock('../hooks/useLoreDocuments', () => ({ refreshLoreDocuments }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn() } }))

import { generateVaultMap, refreshVaultMap, vaultMapUserPrompt } from './vaultMap'
import { splitVaultMap, withVaultMap } from '@shared/engine/lore/vaultMapDocs'

const STRUCTURE: VaultStructure = {
  noteCount: 3,
  aliasNoteCount: 1,
  folders: [
    { path: '01 - Sessions', noteCount: 2, sampleTitles: ['Session 01', 'Session 02'], headings: ['Recap', 'Loot'] },
    { path: '02 - NPCs', noteCount: 1, sampleTitles: ['PC-Alpha'], headings: [] },
  ],
  folderPaths: [],
  noteTypes: [{ type: 'session', count: 2 }, { type: 'npc', count: 1 }],
  frontmatterKeys: [{ key: 'type', count: 3 }, { key: 'aliases', count: 1 }],
}

const MODEL_MAP = {
  folders: [{ path: '01 - Sessions', purpose: 'One note per session.', consultWhen: 'The table recalls earlier play.' }],
  sessionNumbering: 'Two-digit numbers, "Session NN".',
  sessionSummaryHeading: '## Recap',
  noteKinds: [{ kind: 'npc', consultWhen: 'A character speaks or is named.' }],
}

describe('vaultMapUserPrompt', () => {
  it('describes structure only: folders, titles, headings, types and keys', () => {
    const prompt = vaultMapUserPrompt(STRUCTURE)
    expect(prompt).toContain('- 01 - Sessions (2 notes)')
    expect(prompt).toContain('titles: Session 01 | Session 02')
    expect(prompt).toContain('headings: Recap | Loot')
    expect(prompt).toContain('session: 2, npc: 1')
    expect(prompt).toContain('Frontmatter keys: type, aliases')
  })
})

describe('generateVaultMap', () => {
  beforeEach(() => generate.mockReset())

  it('asks the AI chosen for chronicles for strict JSON and sanitises the answer', async () => {
    generate.mockResolvedValue({ text: '```json\n' + JSON.stringify(MODEL_MAP) + '\n```' })
    const map = await generateVaultMap(STRUCTURE)
    expect(generate).toHaveBeenCalledTimes(1)
    const [req, opts] = generate.mock.calls[0]
    expect(req).toMatchObject({ model: 'pro-model', responseFormat: 'json' })
    expect(opts).toMatchObject({ contextLabel: 'Vault map' })
    expect(map.sessionSummaryHeading).toBe('Recap')
    expect(map.folders[0].path).toBe('01 - Sessions')
  })

  it('throws when the answer has nothing usable', async () => {
    generate.mockResolvedValue({ text: 'I cannot help with that.' })
    await expect(generateVaultMap(STRUCTURE)).rejects.toThrow(/usable vault map/)
  })
})

describe('refreshVaultMap', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    generate.mockReset()
    refreshLoreDocuments.mockClear()
    forgetAliasIndex.mockClear()
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  const status = (over: Partial<VaultMapStatus>): Response =>
    new Response(JSON.stringify({ structure: STRUCTURE, fingerprint: 'fp1', map: null, stale: true, ...over }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

  it('makes no AI call while the stored map still matches the vault', async () => {
    fetchMock.mockResolvedValueOnce(status({ stale: false }))
    expect(await refreshVaultMap()).toEqual({ status: 'fresh' })
    expect(forgetAliasIndex).not.toHaveBeenCalled()
    expect(generate).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('writes and stores a map against the fingerprint it was built from', async () => {
    fetchMock.mockResolvedValueOnce(status({ stale: true }))
    fetchMock.mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    generate.mockResolvedValue({ text: JSON.stringify(MODEL_MAP) })
    expect(await refreshVaultMap()).toEqual({ status: 'written' })
    // The new map's roles reach retrieval at once, not after the index cache expires.
    expect(forgetAliasIndex).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/input-folder/vault-map')
    expect(init.method).toBe('PUT')
    expect(JSON.parse(init.body).fingerprint).toBe('fp1')
    expect(refreshLoreDocuments).toHaveBeenCalledTimes(1)
  })

  it('skips an empty vault', async () => {
    fetchMock.mockResolvedValueOnce(status({ structure: { ...STRUCTURE, noteCount: 0, folders: [] } }))
    expect(await refreshVaultMap()).toEqual({ status: 'empty' })
    expect(generate).not.toHaveBeenCalled()
  })

  it('reports a failure instead of throwing', async () => {
    fetchMock.mockResolvedValueOnce(status({ stale: true }))
    generate.mockRejectedValue(new Error('no provider configured'))
    expect(await refreshVaultMap()).toEqual({ status: 'failed', error: 'no provider configured' })
  })
})

describe('splitVaultMap and withVaultMap', () => {
  const doc = (id: string, text: string) => ({ id, name: id, type: 'md', text, sizeBytes: 0, addedAt: '' }) as KBDocument

  it('lifts the map document out of the lore', () => {
    const kb = [doc('__vault-map__', 'the map'), doc('a', 'note a')]
    const { mapText, docs } = splitVaultMap(kb)
    expect(mapText).toBe('the map')
    expect(docs.map((d) => d.id)).toEqual(['a'])
  })

  it('leaves lore without a map untouched', () => {
    const kb = [doc('a', 'note a')]
    expect(splitVaultMap(kb)).toEqual({ mapText: null, docs: kb })
    expect(withVaultMap(null, '### a\nnote a')).toBe('### a\nnote a')
  })

  it('puts the map in front of the lore', () => {
    expect(withVaultMap('the map', '### a\nnote a')).toBe('### VAULT MAP (read this first)\nthe map\n\n---\n\n### a\nnote a')
    expect(withVaultMap('the map', '')).toBe('### VAULT MAP (read this first)\nthe map')
  })
})
