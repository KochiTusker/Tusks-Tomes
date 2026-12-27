// Targeted repair of a part the AI refused. Re-processes ONE refused chunk on
// the AI the user picks from those connected (repairChoices), reusing the exact phase
// prompt builders so the output matches the rest of the run. Pure-ish: the
// runner does the provider call + parse and returns a typed outcome; the caller
// (ChronicleView/RefinementTool) applies the splice/merge to its state via the
// `splice*`/`merge*` helpers below, then persists.
//
// See shared/engine/pipeline/refusalDetection.ts (RefusalRecord) and the manifest plumbing in
// the pipeline for how refusals are recorded in the first place.

import { neverShown, withoutNeverShown } from '@shared/lib/neverShown'
import { stripTableLaughed } from '@shared/contracts/transcriptMarkers'
import { savedHumourTaste } from '@shared/engine/pipeline/runSettings'
import type { RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
import { detectRefusal } from '@shared/engine/pipeline/refusalDetection'
import { FAILSAFE_TARGETS } from '@shared/engine/guardrails/failsafeTargets'
import type { CloudKeyOption } from '@shared/engine/providers/cloudKeys'
import type { CloudProvider } from '@shared/engine/providers/profiles'
import { ensureProvidersInitialized, getCloudProvider, type GeminiTier } from '@shared/engine/providers/providers/index'
import { maxOutputTokensFor } from '@shared/engine/providers/modelLimits'
import type { GenerateRequest, LLMProvider, ProviderName } from '@shared/engine/providers/providers/llm'
import { isCutShort, refusalBehind } from '@shared/engine/providers/providers/shared'
import { leavesOut, markedPart, shortfall, withoutMarks, type AnswerKind } from '@shared/engine/pipeline/wholeAnswer'
import { rawBeside } from '@shared/engine/pipeline/auditParts'
import { tryParseJson } from '@shared/engine/pipeline/jsonExtract'
import { parseCondenseChunk } from '@shared/engine/pipeline/condenseParse'
import {
  phase1GroundParts,
  phase2Audit,
  phase3ChronicleParts,
  phase4Extras,
  phase6CondenseParts,
} from '@shared/engine/pipeline/prompts'
import { meetSpeakers } from '@shared/engine/providers/speakerNames'
import { proportionalChunkTarget } from '@shared/engine/platform/wordCount'
import { keepExchanges, lineChecker, readMoments } from '@shared/engine/pipeline/momentLines'
import { decisionsIn, withoutRemoved } from '@shared/engine/pipeline/removedEntries'
import { appendNovelQuotes, normalizeQuotes } from '@shared/engine/pipeline/quotes'
import type { CondenseOutput, DMAnswers, DMQuestion, ExtrasOutput } from '@shared/engine/pipeline/types'
import { GEMINI_FLASH, GEMINI_PRO } from '@shared/models/catalogue'
import { CODEX_DEFAULT } from '@shared/models/codex'

/** Everything a repair might need from the finished run. The caller (which has
 *  the live run state OR a SavedChronicle) assembles this. `rawTranscript` is
 *  only needed to repair Phase 2 (audit pairs raw with grounded); the rest of
 *  the phases work from `groundedTranscript`/`chronicle`/`sourceSpan`. */
export type RepairContext = {
  groundedTranscript: string
  rawTranscript: string
  chronicle: string
  dmQuestions: DMQuestion[]
  dmAnswers: DMAnswers
  /** Pre-built KB concatenation (caller builds from KB docs). */
  kbConcat: string
  campaign?: string
  sessionNumber?: number
  /** Phase 6 only — desired condensed length. */
  targetWordCount?: number
}

/** One AI a refused part can be written again with. */
export type RepairTarget = {
  /** Unique among the choices. */
  id: string
  label: string
  provider: CloudProvider
  geminiTier?: GeminiTier
  /** Not set for Gemini, where prose goes to Pro and lists go to Flash. */
  model?: string
  /** Who charges for what it writes, in a sentence. */
  pays: string
}

export type RepairOptions = {
  target: RepairTarget
  signal?: AbortSignal
}

/** Every AI connected here that can write a refused part again. The one that
 *  refused it comes last: asked the same thing it is likely to say the same.
 *  Before it, a plan somebody is signed in to (`plans`) and then a free key go
 *  ahead of what may be billed, since the first is the one picked. */
export function repairChoices(connected: CloudKeyOption[], refusedBy?: ProviderName, plans: CloudKeyOption[] = []): RepairTarget[] {
  const signedIn = (key: CloudKeyOption) => plans.some((p) => p.id === key.id)
  const rank = (key: CloudKeyOption) => (signedIn(key) ? 0 : key.id === 'gemini-free' ? 1 : 2)
  const choices = [...connected].sort((a, b) => rank(a) - rank(b)).flatMap((key): RepairTarget[] => {
    if (key.provider === 'openrouter') {
      return FAILSAFE_TARGETS.filter((t) => t.provider === 'openrouter').map((t) => ({
        id: t.modelId,
        label: t.label,
        provider: 'openrouter',
        model: t.modelId,
        pays: 'OpenRouter charges your API key for it.',
      }))
    }
    const model = key.provider === 'claudeCode' ? 'sonnet' : key.provider === 'codex' ? CODEX_DEFAULT : undefined
    const pays =
      rank(key) < 2
        ? 'No extra bill.'
        : key.provider === 'gemini'
          ? 'Google charges your paid key for it.'
          : 'Not signed in with a plan, so this may stop, or be charged by use.'
    return [{ id: key.id, label: key.label, provider: key.provider, geminiTier: key.geminiTier, model, pays }]
  })
  return [...choices.filter((c) => c.provider !== refusedBy), ...choices.filter((c) => c.provider === refusedBy)]
}

export type RepairOutcome =
  | { ok: true; kind: 'prose'; text: string }
  | { ok: true; kind: 'questions'; questions: DMQuestion[] }
  | { ok: true; kind: 'extras'; extras: ExtrasOutput }
  | { ok: true; kind: 'condense'; condensed: CondenseOutput }
  | { ok: false; reason: string; /** Says nothing about the next part, unlike a missing key. */ onlyThisPart?: boolean }

const PROSE_PHASES = new Set(['phase1_ground', 'phase3_chronicle'])

/** Reconstruct the Phase 3 priorTail (the rolling 2000-char window of narrative
 *  the original loop fed each chunk — see pipeline runPhase3) from the chronicle
 *  text BEFORE the marker. Falls back to the chronicle tail when the marker
 *  isn't found, so a repair still gets continuity context. */
export function priorTailBeforeMarker(chronicle: string, marker: string): string {
  const part = markedPart(chronicle, marker)
  const idx = part ? chronicle.indexOf(part) : -1
  const before = idx >= 0 ? chronicle.slice(0, idx) : chronicle
  return withoutMarks(before).slice(-2000)
}

const declinedToo = (target: RepairTarget): Extract<RepairOutcome, { ok: false }> => ({
  ok: false,
  reason: `${target.label} would not write this part either. Try another AI.`,
  onlyThisPart: true,
})

const stoppedPartWay = (target: RepairTarget): Extract<RepairOutcome, { ok: false }> => ({
  ok: false,
  reason: `${target.label} stopped part-way through this part. Try again, or try another AI.`,
  onlyThisPart: true,
})

/** Re-run a prose chunk; it only counts if this AI did not refuse it too, and
 *  wrote the whole of it. */
async function repairProse(
  provider: LLMProvider,
  req: GenerateRequest,
  opts: RepairOptions,
  label: string,
  source: string,
  kind: AnswerKind,
): Promise<RepairOutcome> {
  const { text, cutShort } = await provider.generate(req, { signal: opts.signal, contextLabel: label })
  const check = detectRefusal(text, req.userPrompt.length)
  if (check.reason === 'refusal_phrase' || (check.refused && !cutShort)) return declinedToo(opts.target)
  if (leavesOut(shortfall(text, source, kind, { cutShort }))) return stoppedPartWay(opts.target)
  return { ok: true, kind: 'prose', text: text.trim() }
}

/** Re-run a chunk answered with JSON. `read` gives null for an answer that is
 *  not `what` was asked for. */
async function repairList<T>(
  provider: LLMProvider,
  req: GenerateRequest,
  opts: RepairOptions,
  label: string,
  what: string,
  expectJson: '[' | '{',
  read: (text: string) => T | null,
): Promise<{ list: T } | Extract<RepairOutcome, { ok: false }>> {
  const { text, cutShort } = await provider.generate(req, { signal: opts.signal, contextLabel: label })
  if (cutShort) return stoppedPartWay(opts.target)
  const list = read(text)
  if (list !== null) return { list }
  if (detectRefusal(text, undefined, { expectJson }).refused) return declinedToo(opts.target)
  return { ok: false, reason: `${opts.target.label} did not answer with ${what}. Try again, or try another AI.` }
}

/** Re-process a single refused chunk. Returns the typed output to splice/merge,
 *  or {ok:false} with a human reason (e.g. missing key, still-refused, non-JSON)
 *  — repairs NEVER silently no-op, that was the original bug. */
export async function repairRefusal(
  rec: RefusalRecord,
  ctx: RepairContext,
  opts: RepairOptions,
): Promise<RepairOutcome> {
  const { target } = opts
  // What Tomes never has written is not handed on to another AI to try.
  const source = withoutNeverShown(rec.sourceSpan)
  await ensureProvidersInitialized()
  await meetSpeakers(ctx.rawTranscript, ctx.groundedTranscript)
  const provider = getCloudProvider(target.provider, { geminiTier: target.geminiTier ?? 'auto' })
  // The subscriptions have no key to ask about; a call says what is wrong.
  const hasKey = (provider as { hasKey?: () => boolean }).hasKey?.() ?? true
  if (!hasKey) {
    return { ok: false, reason: `${target.label} is not connected. Connect it in Settings → AI and models, then retry.` }
  }

  const model = target.model ?? (PROSE_PHASES.has(rec.phase) ? GEMINI_PRO : GEMINI_FLASH)
  const total = rec.totalChunks || 1
  const i = rec.chunkIndex
  const baseReq = {
    model,
    maxOutputTokens: maxOutputTokensFor(target.provider, model),
    safetyMode: 'permissive' as const,
    systemPrompt: '',
  }
  const label = `Repair ${rec.phase} chunk ${i + 1}/${total} [${target.label}]`

  try {
    if (rec.phase === 'phase3_chronicle') {
      const parts = phase3ChronicleParts({
        groundedChunk: source,
        dmAnswers: ctx.dmAnswers,
        dmQuestions: ctx.dmQuestions,
        kbConcat: ctx.kbConcat,
        index: i,
        total,
        priorTail: priorTailBeforeMarker(ctx.chronicle, rec.marker),
      })
      const written = await repairProse(
        provider,
        { ...baseReq, cacheablePrefix: parts.cacheablePrefix, userPrompt: parts.userPrompt },
        opts,
        label,
        source,
        'prose',
      )
      return written.ok && written.kind === 'prose' ? { ...written, text: withoutNeverShown(written.text) } : written
    }

    if (rec.phase === 'phase1_ground') {
      const parts = phase1GroundParts({
        chunk: source,
        kbConcat: ctx.kbConcat,
        index: i,
        total,
      })
      return await repairProse(
        provider,
        { ...baseReq, cacheablePrefix: parts.cacheablePrefix, userPrompt: parts.userPrompt },
        opts,
        label,
        source,
        'copy',
      )
    }

    if (rec.phase === 'phase2_audit') {
      // Audit pairs raw with grounded. The grounded span is stored; the raw one
      // is found by its words, without the laugh marks, as the audit read it.
      const rawChunk = withoutNeverShown(rawBeside(stripTableLaughed(ctx.rawTranscript), rec.sourceSpan) ?? source)
      const userPrompt = phase2Audit({ rawChunk, groundedChunk: source, kbConcat: ctx.kbConcat, index: i, total })
      const answer = await repairList(provider, { ...baseReq, userPrompt }, opts, label, 'a list of questions', '[', (text) => {
        const parsed = tryParseJson<DMQuestion[]>(text, '[')
        return Array.isArray(parsed) ? parsed : null
      })
      if (!('list' in answer)) return answer
      const questions = answer.list
        .filter((q) => q && typeof q === 'object' && q.question && !neverShown(`${q.question}\n${q.context ?? ''}`))
        .map((q, j) => ({
          id: q.id || `q-repair-${i + 1}-${j + 1}`,
          question: q.question,
          context: q.context,
        }))
      return { ok: true, kind: 'questions', questions }
    }

    if (rec.phase === 'phase4_extras') {
      const humour = await savedHumourTaste()
      const userPrompt = phase4Extras({ groundedChunk: source, dmAnswers: ctx.dmAnswers, kbConcat: ctx.kbConcat, index: i, total, humour })
      const answer = await repairList(provider, { ...baseReq, userPrompt }, opts, label, 'a list of extras', '{', (text) =>
        tryParseJson<ExtrasOutput>(text, '{'),
      )
      if (!('list' in answer)) return answer
      const parsed = answer.list
      return {
        ok: true,
        kind: 'extras',
        extras: {
          ...readMoments(parsed, lineChecker(source)),
          quotes: normalizeQuotes(parsed.quotes),
        },
      }
    }

    if (rec.phase === 'phase6_condense') {
      // The span is one chunk of the full chronicle. Target only its
      // proportional share of the whole condensed length, mirroring the
      // per-chunk split runPhase6 applies — otherwise re-condensing one span
      // to the whole target would overshoot.
      const chunkTargetWordCount = proportionalChunkTarget(
        ctx.targetWordCount,
        source.length,
        ctx.chronicle.length,
      )
      const parts = phase6CondenseParts({
        chronicle: source,
        campaign: ctx.campaign ?? '',
        sessionNumber: ctx.sessionNumber ?? 0,
        kbConcat: ctx.kbConcat,
        dmAnswers: ctx.dmAnswers,
        targetWordCount: ctx.targetWordCount,
        chunkTargetWordCount,
      })
      const answer = await repairList(
        provider,
        { ...baseReq, cacheablePrefix: parts.cacheablePrefix, userPrompt: parts.userPrompt },
        opts,
        label,
        'a condensed part',
        '{',
        parseCondenseChunk,
      )
      if (!('list' in answer)) return answer
      return { ok: true, kind: 'condense', condensed: { ...answer.list, bulletPoints: [] } }
    }

    return { ok: false, reason: `Repair is not supported for phase "${rec.phase}".` }
  } catch (err) {
    if (refusalBehind(err)) return declinedToo(target)
    if (isCutShort(err)) return stoppedPartWay(target)
    return { ok: false, reason: (err as Error)?.message ?? String(err) }
  }
}

// ───────────────────── pure apply helpers ─────────────────────
// The UI calls these to fold a successful outcome into its state, then persists.

/** Splice repaired prose into a document by replacing the anchor (Phase 3's
 *  marker, or Phase 1's passthrough source span). Returns the new document and
 *  whether the anchor was found (false → the UI should warn rather than
 *  silently lose the repair). A passage somebody has edited since keeps their
 *  words, with the new ones below (`edited`). */
export function spliceProse(doc: string, anchor: string, replacement: string): { doc: string; found: boolean; edited?: true } {
  // The blank lines around it are the document's: a part that opens or ends the
  // chronicle has none on that side, and any other keeps them.
  const at = markedPart(doc, anchor)
  if (!at) return { doc, found: false }
  if (at === anchor.trim()) return { doc: doc.replace(at, () => replacement), found: true }
  return { doc: doc.replace(at, () => `${withoutMarks(at).trim()}\n\n${replacement}`), found: true, edited: true }
}

/** Merge repaired audit questions into the existing set, deduped by normalised
 *  question text — matches the pipeline's Phase 2 dedup. */
export function mergeQuestions(existing: DMQuestion[], incoming: DMQuestion[]): DMQuestion[] {
  const seen = new Set(existing.map((q) => q.question.trim().toLowerCase()))
  const novel = incoming.filter((q) => !seen.has(q.question.trim().toLowerCase()))
  return [...existing, ...novel]
}

/** Merge repaired extras into the existing set, deduped like the pipeline
 *  (jest/gore exact-string, quotes by speaker+line — per exchange turn too). */
export function mergeExtras(existing: ExtrasOutput, answer: ExtrasOutput): ExtrasOutput {
  const incoming = withoutRemoved(answer, decisionsIn(existing))
  const seenJests = new Set(existing.jests)
  const seenGore = new Set(existing.gore)
  return keepExchanges(
    {
      jests: [...existing.jests, ...incoming.jests.filter((j) => !seenJests.has(j))],
      gore: [...existing.gore, ...incoming.gore.filter((g) => !seenGore.has(g))],
      quotes: appendNovelQuotes(existing.quotes, incoming.quotes),
      ...(existing.declined ? { declined: existing.declined } : {}),
      ...(existing.unchecked ? { unchecked: existing.unchecked } : {}),
      ...(existing.removed ? { removed: existing.removed } : {}),
      // What is found now has no choice yet: the page asks about it.
      ...(existing.chosen ? { chosen: true as const } : {}),
    },
    existing.exchanges,
    incoming.exchanges,
  )
}
