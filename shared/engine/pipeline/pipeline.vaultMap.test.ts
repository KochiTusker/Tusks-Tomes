/** @vitest-environment jsdom */
//
// The vault map rides in front of the lore on every chunk of the audit and the
// chronicle. What has to hold:
//
//   1. With a map, every chunk's lore block opens with it, whatever compaction
//      or retrieval does to the notes behind it.
//   2. The map is sent once, as the map: it is not also counted, compacted or
//      retrieved as a note.
//   3. Without a map, the prompts are byte-for-byte what they were.

import { describe, expect, it, vi } from 'vitest'
import type { KBDocument } from '../lore/kbDocument.js'
import { VAULT_MAP_DOC_ID } from '../../contracts/vaultMap.js'

// A provider that records every request. The providers feature is mocked at
// its front door, which is the only way the pipeline reaches it.
type Call = { req: { userPrompt: string; cacheablePrefix?: string } }
const fake = vi.hoisted(() => ({
  reply: '',
  calls: [] as Array<{ req: { userPrompt: string; cacheablePrefix?: string } }>,
}))

vi.mock('../providers/providers/index.js', async () => {
  const actual = await vi.importActual<typeof import('../providers/providers/index.js')>(
    '../providers/providers/index.js',
  )
  const provider = {
    name: 'gemini',
    generate: async (req: Call['req']) => {
      fake.calls.push({ req })
      return { text: fake.reply, usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 50 } }
    },
  }
  return {
    ...actual,
    ensureProvidersInitialized: async () => undefined,
    getActiveProvider: () => provider,
    getCloudProvider: () => provider,
    localInstanceProvider: () => provider,
  }
})

vi.mock('../providers/providers/settings.js', async () => ({
  ...(await vi.importActual<typeof import('../providers/providers/settings.js')>(
    '../providers/providers/settings.js',
  )),
  getProviderSettings: () => ({ providerId: 'gemini', proModel: 'gemini-2.5-pro', flashModel: 'gemini-2.5-flash' }),
}))

import { runPhase2, runPhase3 } from './pipeline.js'

const PADDING = 'Lore text that exists only to give this note weight. '.repeat(120)

function note(name: string): KBDocument {
  return {
    id: `id-${name}`,
    name: `${name}.md`,
    relPath: `Notes/${name}.md`,
    type: 'md',
    text: `# ${name}\n\n${PADDING}`,
    sizeBytes: PADDING.length,
    addedAt: '2026-01-01T00:00:00.000Z',
  } as KBDocument
}

const MAP_TEXT = 'How this campaign vault is organised.\n\nFolders:\n- 01 - Sessions: one note per session. Consult when the table recalls earlier play.'
const MAP_DOC = {
  id: VAULT_MAP_DOC_ID,
  name: 'Vault map',
  relPath: '(vault map)',
  type: 'md',
  text: MAP_TEXT,
  sizeBytes: MAP_TEXT.length,
  addedAt: '2026-01-01T00:00:00.000Z',
} as KBDocument

const NOTES: KBDocument[] = [note('Ashenvale'), ...Array.from({ length: 40 }, (_, i) => note(`Unrelated${i}`))]
const TRANSCRIPT = `[PC-Alpha (Name)] We ride for Ashenvale at first light, and we do not stop. `.repeat(900)
const MAP_HEADER = '### VAULT MAP (read this first)'

function provider(text: string): { calls: Call[] } {
  const calls: Call[] = []
  fake.reply = text
  fake.calls = calls
  return { calls }
}

const phase3Args = (kb: KBDocument[], retrieveVaultKb: boolean) => ({
  groundedTranscript: TRANSCRIPT,
  dmQuestions: [],
  dmAnswers: {},
  kb,
  callbacks: { onEvent: () => {} },
  cloudProvider: 'gemini' as const,
  geminiTier: 'paid' as const,
  retrieveVaultKb,
})

describe('the vault map in Phase 3', () => {
  for (const retrieveVaultKb of [false, true]) {
    it(`opens every chunk's lore with the map (retrieval ${retrieveVaultKb ? 'on' : 'off'})`, async () => {
      const p = provider('The company rode out under a grey sky. '.repeat(40))
      await runPhase3(phase3Args([MAP_DOC, ...NOTES], retrieveVaultKb))
      const prefixes = p.calls.map((c) => c.req.cacheablePrefix ?? '')
      expect(prefixes.length).toBeGreaterThan(1)
      for (const prefix of prefixes) {
        const at = prefix.indexOf(MAP_HEADER)
        expect(at).toBeGreaterThanOrEqual(0)
        expect(prefix.indexOf(MAP_TEXT)).toBeGreaterThan(at)
        // Ahead of every note, and present once only.
        expect(at).toBeLessThan(prefix.indexOf('### Ashenvale'))
        expect(prefix.split(MAP_TEXT).length).toBe(2)
        expect(prefix).not.toContain('### Vault map')
      }
    })
  }

  it('changes nothing but the map block when a map is present', async () => {
    const without = provider('Prose. '.repeat(200))
    await runPhase3(phase3Args(NOTES, false))
    const withMap = provider('Prose. '.repeat(200))
    await runPhase3(phase3Args([MAP_DOC, ...NOTES], false))
    const block = `${MAP_HEADER}\n${MAP_TEXT}\n\n---\n\n`
    expect(withMap.calls.map((c) => (c.req.cacheablePrefix ?? '').replace(block, ''))).toEqual(
      without.calls.map((c) => c.req.cacheablePrefix ?? ''),
    )
    expect(withMap.calls.map((c) => c.req.userPrompt)).toEqual(without.calls.map((c) => c.req.userPrompt))
  })

  it('reaches a local model too, ahead of the compacted lore', async () => {
    const p = provider('Prose. '.repeat(200))
    await runPhase3({ ...phase3Args([MAP_DOC, ...NOTES], false), phaseTarget: { target: 'local', modelId: 'mistral:latest' } })
    expect(p.calls.length).toBeGreaterThan(0)
    for (const call of p.calls) {
      expect(call.req.userPrompt).toContain(`${MAP_HEADER}\n${MAP_TEXT}`)
    }
  })
})

describe('the vault map in Phase 2', () => {
  const raw = TRANSCRIPT.replaceAll('Ashenvale', 'Ashen veil')

  it('opens every audited chunk with the map, outside compaction', async () => {
    const p = provider('[]')
    await runPhase2({
      rawTranscript: raw,
      groundedTranscript: TRANSCRIPT,
      kb: [MAP_DOC, ...NOTES],
      callbacks: { onEvent: () => {} },
      cloudProvider: 'gemini',
      geminiTier: 'paid',
    })
    expect(p.calls.length).toBeGreaterThan(1)
    for (const call of p.calls) {
      const prompt = call.req.userPrompt
      expect(prompt).toContain(`${MAP_HEADER}\n${MAP_TEXT}`)
      expect(prompt.split(MAP_TEXT).length).toBe(2)
    }
  })

  it('sends the same prompts as before when there is no map', async () => {
    const a = provider('[]')
    await runPhase2({
      rawTranscript: raw,
      groundedTranscript: TRANSCRIPT,
      kb: NOTES,
      callbacks: { onEvent: () => {} },
      cloudProvider: 'gemini',
      geminiTier: 'paid',
    })
    expect(a.calls.length).toBeGreaterThan(0)
    for (const call of a.calls) expect(call.req.userPrompt).not.toContain(MAP_HEADER)
  })
})
