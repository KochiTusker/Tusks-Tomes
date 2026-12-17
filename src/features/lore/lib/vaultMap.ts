// The vault map pass, client side.
//
// After a vault re-index, refreshVaultMap() asks the server for the vault's
// structure. When the stored map no longer matches it (folders or note types
// changed, or there is no map yet), the active AI provider writes a new map
// from that structure alone, and it is stored back on the server. The phases
// then find it at the front of the lore documents (see splitVaultMap).
//
// The folder roles in the map become the lore folder's vault layout file when
// the server stores it (shared/contracts/vaultLayout.ts).
//
// The call is one-shot and runs the same way persona generation does
// (src/features/personas/lib/personas/generate.ts): whichever provider is
// active, its 'pro' model, strict JSON. The prompt lives here rather than in
// pipeline/lib/prompts.ts because it is not a pipeline phase, and the pipeline
// imports this feature, so reaching back into it would close an import cycle.

import { ensureProvidersInitialized, getActiveProvider, getModelForTier } from '@/features/providers'
import { apiJson } from '@/platform/apiClient'
import type { KBDocument } from '@/features/pipeline'
import {
  sanitizeVaultMap,
  VAULT_MAP_DOC_ID,
  type VaultMap,
  type VaultMapStatus,
  type VaultStructure,
} from '@shared/contracts/vaultMap'
import { toast } from 'sonner'
import { refreshLoreDocuments } from '../hooks/useLoreDocuments'
import { forgetAliasIndex } from './aliasIndexClient'

const SYSTEM_PROMPT = `You map the structure of a Dungeons & Dragons campaign vault (an Obsidian folder of Markdown notes) for a tool that writes session chronicles from transcripts. You see only folder names, a few note titles per folder, frontmatter keys, note types and common section headings. You never see note text.

Your map is read before the lore on every chunk of a transcript, so a model can tell which notes are worth reading for what it is looking at. Be concrete and brief. Describe only what the structure shows; when a folder's purpose is unclear from its name and titles, say so rather than guess.

Give every folder one role:
- "canon": in-world lore (characters, places, factions, gods, items, plot threads).
- "session-log": one note per played session (recaps, session notes).
- "reference": out-of-world material worth keeping (rules, craft advice, inspiration, third-party sources).
- "exclude": not lore at all (templates, scaffolding, indexes, tooling output, the GM's unplayed plans and ideas, superseded drafts). Notes in an excluded folder are never read.
When unsure between canon and anything else, choose canon: an excluded folder's notes are lost to the chronicle.

Return STRICT JSON with this shape and nothing else:
{
  "folders": [{ "path": "<folder path exactly as given>", "purpose": "<what the folder holds, one sentence>", "consultWhen": "<when its notes are worth reading, one sentence>", "role": "canon" | "session-log" | "reference" | "exclude" }],
  "sessionNumbering": "<how session notes are numbered and named, one sentence, or empty string if there are none>",
  "sessionSummaryHeading": "<the section heading that summarises a session, exactly as given, or empty string>",
  "noteKinds": [{ "kind": "<a note type>", "consultWhen": "<when this kind of note is worth reading, one sentence>" }]
}

No markdown fences. No commentary. JSON only.`

/** The user prompt: the structure, as compact text. */
export function vaultMapUserPrompt(structure: VaultStructure): string {
  const lines: string[] = [
    `The vault has ${structure.noteCount} notes. ${structure.aliasNoteCount} declare aliases.`,
    '',
    'Folders (path, note count, sample titles, common headings):',
  ]
  for (const f of structure.folders) {
    lines.push(`- ${f.path} (${f.noteCount} notes)`)
    if (f.sampleTitles.length) lines.push(`  titles: ${f.sampleTitles.join(' | ')}`)
    if (f.headings.length) lines.push(`  headings: ${f.headings.join(' | ')}`)
  }
  if (structure.noteTypes.length) {
    lines.push('', `Note types (type: count): ${structure.noteTypes.map((t) => `${t.type}: ${t.count}`).join(', ')}`)
  }
  if (structure.frontmatterKeys.length) {
    lines.push('', `Frontmatter keys: ${structure.frontmatterKeys.map((k) => k.key).join(', ')}`)
  }
  lines.push('', 'Write the map. JSON only.')
  return lines.join('\n')
}

function parseJsonObject(text: string): unknown {
  const s = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  try {
    return JSON.parse(s)
  } catch {
    const first = s.indexOf('{')
    const last = s.lastIndexOf('}')
    if (first < 0 || last <= first) return null
    try {
      return JSON.parse(s.slice(first, last + 1))
    } catch {
      return null
    }
  }
}

/** Ask the active provider to write a map for this structure. Throws on a
 *  provider error or an answer with nothing usable in it. */
export async function generateVaultMap(structure: VaultStructure, signal?: AbortSignal): Promise<VaultMap> {
  await ensureProvidersInitialized()
  const provider = getActiveProvider()
  const res = await provider.generate(
    {
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: vaultMapUserPrompt(structure),
      model: getModelForTier('pro'),
      maxOutputTokens: 4000,
      temperature: 0.2,
      responseFormat: 'json',
    },
    { signal, contextLabel: 'Vault map' },
  )
  const map = sanitizeVaultMap(parseJsonObject(res.text))
  if (!map) throw new Error('The model did not return a usable vault map.')
  return map
}

export type VaultMapRefresh =
  | { status: 'fresh' }
  | { status: 'written' }
  | { status: 'empty' }
  | { status: 'failed'; error: string }

/** Run the map pass if the vault's shape has changed since the last map.
 *  Called after every re-index. Never throws: a vault with no map is a vault
 *  the phases read exactly as they did before the map existed. */
export async function refreshVaultMap(opts: { force?: boolean; signal?: AbortSignal } = {}): Promise<VaultMapRefresh> {
  try {
    const current = await apiJson<VaultMapStatus>('/api/obsidian/vault-map', { errorMode: 'json' })
    if (!current.stale && !opts.force) return { status: 'fresh' }
    if (current.structure.noteCount === 0) return { status: 'empty' }
    const map = await generateVaultMap(current.structure, opts.signal)
    await apiJson('/api/obsidian/vault-map', {
      method: 'PUT',
      body: { fingerprint: current.fingerprint, map },
      errorMode: 'json',
    })
    // The map's folder roles changed the lore folder's layout file, which
    // retrieval reads with the alias index.
    forgetAliasIndex()
    await refreshLoreDocuments()
    return { status: 'written' }
  } catch (err) {
    console.warn('[vault-map] map pass skipped:', (err as Error).message)
    return { status: 'failed', error: (err as Error).message }
  }
}

/** Start the map pass after a re-index without holding up the caller, and
 *  say what happened only when something did. */
export function startVaultMapPass(): void {
  void refreshVaultMap().then((r) => {
    if (r.status === 'written') toast.success('Vault map updated.')
    else if (r.status === 'failed') toast.warning(`The vault map was not updated: ${r.error}`)
  })
}

/** Lift the vault map out of the lore documents. The phases put `mapText`
 *  ahead of the lore and use `docs` for everything else (compaction,
 *  retrieval, sizing), so the map is never trimmed away with the lore. */
export function splitVaultMap(kb: KBDocument[]): { mapText: string | null; docs: KBDocument[] } {
  const map = kb.find((d) => d.id === VAULT_MAP_DOC_ID)
  if (!map) return { mapText: null, docs: kb }
  return { mapText: map.text.trim() || null, docs: kb.filter((d) => d !== map) }
}

/** The lore block a phase sends, with the map in front of it when there is
 *  one. Without a map the lore block is returned unchanged, byte for byte. */
export function withVaultMap(mapText: string | null, kbConcat: string): string {
  if (!mapText) return kbConcat
  const header = `### VAULT MAP (read this first)\n${mapText}`
  return kbConcat ? `${header}\n\n---\n\n${kbConcat}` : header
}
