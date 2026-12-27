/** @vitest-environment jsdom */
//
// The audit reads all of a session recorded with a track per person, each part
// beside its own raw text.

import { beforeEach, expect, it, vi } from 'vitest'

const provider: { current: LLMProvider | null } = { current: null }

vi.mock('@shared/engine/providers/providers/index', async () => ({
  ...(await vi.importActual<object>('@shared/engine/providers/providers/index')),
  ensureProvidersInitialized: vi.fn(async () => undefined),
  getActiveProvider: vi.fn(() => provider.current),
  getCloudProvider: vi.fn(() => provider.current),
}))
vi.mock('@shared/engine/providers/providers/settings', async () => ({
  ...(await vi.importActual<object>('@shared/engine/providers/providers/settings')),
  isLocalProvider: vi.fn(() => false),
}))
vi.mock('@shared/engine/corrections/glossary', () => ({
  getGlossary: vi.fn(async () => ({ version: 1, safeReplacements: [], contextualHints: [] })),
  subscribeGlossary: vi.fn(() => () => {}),
}))
vi.mock('@shared/engine/lore/aliasIndexClient', () => ({
  getAliasIndex: vi.fn(async () => null),
  getRetrievalProfile: vi.fn(async () => null),
}))

import { runPhase1, runPhase2 } from '@shared/engine/pipeline/pipeline'
import type { LLMProvider } from '@shared/engine/providers/providers/llm'

const LINES = 1_400
const TAGS = ['[Dungeon Master (DM)]', '[PC-Alpha (Name)]', '[PC-Beta (Name)]']
const SESSION = Array.from(
  { length: LINES },
  (_, i) => `${TAGS[i % 3]} line${i} the mule ${'walks on '.repeat(1 + (i % 6))}and Morvin waves.`,
).join('\n')

const moments = (s: string) => [...s.matchAll(/line(\d+)\b/g)].map((m) => Number(m[1]))
const LAST = `line${LINES - 1} the mule`

let audited: Array<{ raw: number[]; grounded: number[] }>

beforeEach(() => {
  audited = []
  provider.current = {
    name: 'gemini',
    generate: async ({ userPrompt }) => {
      const reply = (text: string) => ({ text, usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 } })
      const toGround = userPrompt.match(/# RAW TRANSCRIPT CHUNK \d+ of \d+\n([\s\S]*?)\n\n# OUTPUT/)
      if (toGround) return reply(toGround[1].replaceAll('Morvin', 'Morvan'))
      const [, raw, grounded] = userPrompt.match(/# RAW TRANSCRIPT CHUNK [^\n]*\n([\s\S]*?)\n\n# GROUNDED[^\n]*\n([\s\S]*?)\n\n# WHEN TO ASK/)!
      audited.push({ raw: moments(raw), grounded: moments(grounded) })
      return reply(JSON.stringify(grounded.includes(LAST) ? [{ fix: { original: `${LAST} walks`, corrected: `${LAST} talks` } }] : []))
    },
    getNextDelayMs: () => 0,
    listModels: async () => [],
  } as LLMProvider
})

it('audits every line beside its own raw text, and fixes a slip in the last one', async () => {
  const common = {
    rawTranscript: SESSION,
    kb: [],
    callbacks: { onEvent: () => {} },
    cloudProvider: 'gemini' as const,
    geminiTier: 'paid' as const,
    model: 'gemini-2.5-flash',
  }
  const groundedTranscript = await runPhase1(common)
  const found = await runPhase2({ ...common, groundedTranscript })

  expect(audited.length).toBeGreaterThan(4)
  for (const part of audited) expect(part.raw).toEqual(part.grounded)
  expect(audited.flatMap((part) => part.grounded)).toEqual(Array.from({ length: LINES }, (_, i) => i))
  expect(found.groundedTranscript).toBe(groundedTranscript.replace(`${LAST} walks`, `${LAST} talks`))
})
