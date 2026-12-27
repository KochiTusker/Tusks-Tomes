import {
  MAX_OUTPUT_TOKENS,
  estimateTokensFromChars,
} from '@/features/providers'
import {
  chunkSizeFor as chunkSizeForProvider,
  buildKbConcat,
  sbvRepair,
  sbvRepairParts,
  sleepWithCountdown,
  cleanupTranscript,
  type CleanupReport,
} from '@/features/pipeline'
import { meetSpeakers } from '@shared/engine/providers/speakerNames'
import { isCutShort, refusalBehind } from '@shared/engine/providers/providers/shared'
import { chosenAi } from '@shared/engine/pipeline/chosenAi'
import {
  combineRules,
  formatContextualHints,
  preGround,
  type PreGroundReport,
  getGlossary,
} from '@/features/corrections'
import type { KBDocument } from '@shared/engine/lore/kbDocument'
import type { SbvCue } from '@/features/pipeline'

export type SbvGroundEvent =
  | { type: 'start'; totalChunks: number; totalCues: number }
  | {
      type: 'chunk_done'
      chunkIndex: number
      totalChunks: number
      cuesUpdated: SbvCue[]
      changedInThisChunk: number
      totalChangedSoFar: number
    }
  | { type: 'countdown'; msRemaining: number }
  | { type: 'pre_ground'; report: PreGroundReport }
  | { type: 'cleanup'; report: CleanupReport }
  /** `skipped`: cues the AI gave nothing for, which keep their own words. */
  | { type: 'complete'; cues: SbvCue[]; totalChanged: number; skipped?: number }

export type SbvGroundCallbacks = {
  onEvent: (e: SbvGroundEvent) => void
  signal?: AbortSignal
}

type CueRange = { start: number; end: number }

/** Default target chars for SBV chunking when the caller doesn't pass one.
 *  Matches the Gemini-paid Phase 1 size; the actual repair pipeline at
 *  runtime overrides this with a provider-specific value. */
const SBV_DEFAULT_CHUNK_CHARS = 30_000

/** Pack contiguous cues into chunks whose marked-up text fits the target. */
export function packCueChunks(cues: SbvCue[], target: number = SBV_DEFAULT_CHUNK_CHARS): CueRange[] {
  if (!cues.length) return []
  const ranges: CueRange[] = []
  let curStart = 0
  let curLen = 0
  for (let i = 0; i < cues.length; i++) {
    // Estimate the marked line length for this cue.
    const markerOverhead = `[${i + 1}] \n`.length
    const lineLen = markerOverhead + cues[i].text.length
    if (curLen > 0 && curLen + lineLen > target) {
      ranges.push({ start: curStart, end: i })
      curStart = i
      curLen = 0
    }
    curLen += lineLen
  }
  if (curStart < cues.length) ranges.push({ start: curStart, end: cues.length })
  return ranges
}

function buildMarkedLines(cues: SbvCue[], lines: number[]): string {
  const out: string[] = []
  for (const i of lines) {
    // Flatten any internal newlines so each cue is exactly one line in the prompt.
    const flat = cues[i].text.replace(/\s*\n\s*/g, ' ').trim()
    // Use 1-based numbering matching cue position in the original file.
    out.push(`[${i + 1}] ${flat}`)
  }
  return out.join('\n')
}

const MARKER_RE = /^\s*\[(\d+)\]\s*(.*)$/

/** Parse the model's marked output into a Map<lineNumber, correctedText>. */
export function parseMarkedOutput(raw: string): Map<number, string> {
  const result = new Map<number, string>()
  // Strip code fences if the model wrapped things despite the prompt.
  const cleaned = raw
    .replace(/^\s*```(?:\w+)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')

  // Some models emit a marker followed by wrapped continuation lines.
  // Walk lines and accumulate continuation into the most recent marker.
  let lastNum: number | null = null
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const line = rawLine.replace(/\s+$/, '')
    if (!line.trim()) {
      lastNum = null
      continue
    }
    const m = line.match(MARKER_RE)
    if (m) {
      lastNum = Number(m[1])
      result.set(lastNum, (m[2] ?? '').trim())
    } else if (lastNum != null) {
      const existing = result.get(lastNum) ?? ''
      result.set(lastNum, (existing ? existing + ' ' : '') + line.trim())
    }
  }
  return result
}

/** Apply a chunk's corrections to the cue array. Returns count of changes made. */
function applyChunkCorrections(
  cues: SbvCue[],
  range: CueRange,
  corrections: Map<number, string>
): { updatedCues: SbvCue[]; changed: number } {
  const updatedCues = cues.slice()
  let changed = 0
  for (let i = range.start; i < range.end; i++) {
    const lineNum = i + 1
    const corrected = corrections.get(lineNum)
    if (corrected == null) continue // Missing → keep original (defensive)
    const cleaned = corrected.trim()
    if (!cleaned) continue // Empty → keep original
    if (cleaned !== cues[i].text.replace(/\s*\n\s*/g, ' ').trim()) {
      updatedCues[i] = { ...cues[i], text: cleaned }
      changed++
    }
  }
  return { updatedCues, changed }
}

/**
 * Run grounding over an SBV cue list. Each chunk is sent to the chronicle's AI with [N]
 * markers; the response is parsed and corrections are applied per cue.
 * Cues with missing or empty corrections are asked for again, and keep their
 * original text if that brings nothing.
 */
export async function groundSbvCues(args: {
  cues: SbvCue[]
  kb: KBDocument[]
  callbacks: SbvGroundCallbacks
  startChunkIndex?: number
  priorCues?: SbvCue[]
  priorChanged?: number
}): Promise<{ cues: SbvCue[]; totalChanged: number }> {
  const { cues, kb, callbacks } = args
  const startChunkIndex = args.startChunkIndex ?? 0
  await meetSpeakers(cues.map((c) => c.text).join('\n'))

  // Load the user glossary once per run; merge with the built-in dictionary.
  const glossary = await getGlossary()
  const allRules = combineRules(glossary.safeReplacements)

  // 1. Per-cue text cleanup (markers, fillers, whitespace). Timestamps
  //    untouched since cue ordering is preserved.
  let cleanupTotalMarkers = 0
  let cleanupTotalFillers = 0
  let cleanupAnyWhitespace = false

  // 2. Per-cue safeReplacements (user glossary + dndDictionary.ts).
  let preGroundedChanged = 0
  const aggregatePerRule = new Map<string, { from: string; to: string; count: number }>()

  const cleanedCues = cues.map((c) => {
    // Cleanup first
    const { text: afterCleanup, report: cleanupRpt } = cleanupTranscript(c.text)
    cleanupTotalMarkers += cleanupRpt.markersStripped
    cleanupTotalFillers += cleanupRpt.fillersCollapsed
    if (cleanupRpt.whitespaceNormalized) cleanupAnyWhitespace = true

    // Then pre-ground
    const { text: cleaned, report } = preGround(afterCleanup, allRules)
    for (const r of report.perRule) {
      const key = `${r.from}::${r.to}`
      const existing = aggregatePerRule.get(key)
      if (existing) existing.count += r.count
      else aggregatePerRule.set(key, { ...r })
    }
    const changed = afterCleanup !== c.text || cleaned !== afterCleanup
    if (changed) {
      preGroundedChanged++
      return { ...c, text: cleaned }
    }
    return c
  })

  if (cleanupTotalMarkers > 0 || cleanupTotalFillers > 0 || cleanupAnyWhitespace) {
    callbacks.onEvent({
      type: 'cleanup',
      report: {
        markersStripped: cleanupTotalMarkers,
        fillersCollapsed: cleanupTotalFillers,
        whitespaceNormalized: cleanupAnyWhitespace,
      },
    })
  }
  const aggregateReport: PreGroundReport = {
    perRule: Array.from(aggregatePerRule.values()),
    totalReplacements: Array.from(aggregatePerRule.values()).reduce(
      (acc, r) => acc + r.count,
      0
    ),
  }
  if (aggregateReport.totalReplacements > 0) {
    callbacks.onEvent({ type: 'pre_ground', report: aggregateReport })
  }

  const contextualHintsBlock = formatContextualHints(glossary.contextualHints)

  // Pack chunks AFTER pre-grounding so chunk sizing reflects the actual prompt.
  // Local providers get smaller packs so each call's prompt fits the GPU's VRAM.
  const { provider, model, isLocal: usingLocal, cloudProvider } = await chosenAi()
  const targetChars = chunkSizeForProvider({ phase: 'p1', isLocal: usingLocal, cloudProvider })
  const ranges = packCueChunks(cleanedCues, targetChars)

  let workingCues = args.priorCues ? args.priorCues.slice() : cleanedCues.slice()
  let totalChanged = args.priorChanged ?? preGroundedChanged

  callbacks.onEvent({
    type: 'start',
    totalChunks: ranges.length,
    totalCues: cues.length,
  })

  if (!ranges.length) {
    callbacks.onEvent({ type: 'complete', cues: workingCues, totalChanged })
    return { cues: workingCues, totalChanged }
  }

  const kbConcat = buildKbConcat(kb)

  /** What the AI makes of these cues. One that stops part-way, or declines,
   *  gives those it got to. */
  const ask = async (lines: number[], i: number): Promise<{ corrections: Map<number, string>; declined?: boolean }> => {
    const promptArgs = {
      kbConcat,
      markedLines: buildMarkedLines(cleanedCues, lines),
      index: i,
      total: ranges.length,
      contextualHintsBlock,
    }
    const { cacheablePrefix, userPrompt }: { cacheablePrefix?: string; userPrompt: string } = usingLocal
      ? { userPrompt: sbvRepair(promptArgs) }
      : sbvRepairParts(promptArgs)

    // Pace before each cloud call — provider's RateLimitState owns the math.
    if (!usingLocal) {
      const promptChars = (cacheablePrefix?.length ?? 0) + userPrompt.length
      const delayMs = provider.getNextDelayMs?.(estimateTokensFromChars(promptChars)) ?? 0
      if (delayMs > 0) {
        await sleepWithCountdown(delayMs, callbacks.signal, (ms) =>
          callbacks.onEvent({ type: 'countdown', msRemaining: ms })
        )
      }
    }

    try {
      const { text, cutShort } = await provider.generate(
        {
          systemPrompt: '',
          cacheablePrefix,
          userPrompt,
          model,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          safetyMode: 'permissive',
        },
        {
          signal: callbacks.signal,
          contextLabel: `SBV Repair — chunk ${i + 1}/${ranges.length}`,
        }
      )
      const corrections = parseMarkedOutput(text)
      // An answer that stops early may have stopped in the middle of a cue.
      const last = Math.max(...corrections.keys())
      if (cutShort || lines.some((n) => n + 1 > last)) corrections.delete(last)
      return { corrections }
    } catch (err) {
      if (callbacks.signal?.aborted || !(refusalBehind(err) || isCutShort(err))) throw err
      return { corrections: new Map(), declined: refusalBehind(err) !== null }
    }
  }

  let skipped = 0
  for (let i = startChunkIndex; i < ranges.length; i++) {
    if (callbacks.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const range = ranges[i]
    const asked = Array.from({ length: range.end - range.start }, (_, n) => range.start + n)
    const { corrections, declined } = await ask(asked, i)
    const leftOut = () => asked.filter((n) => cleanedCues[n].text.trim() && !corrections.get(n + 1)?.trim())
    // What it left out is asked for once more, in two smaller pieces.
    const again = declined ? [] : leftOut()
    for (const piece of [again.slice(0, Math.ceil(again.length / 2)), again.slice(Math.ceil(again.length / 2))]) {
      if (!piece.length) continue
      for (const [line, text] of (await ask(piece, i)).corrections) corrections.set(line, text)
    }
    skipped += leftOut().length
    const { updatedCues, changed } = applyChunkCorrections(workingCues, range, corrections)
    workingCues = updatedCues
    totalChanged += changed
    callbacks.onEvent({
      type: 'chunk_done',
      chunkIndex: i,
      totalChunks: ranges.length,
      cuesUpdated: workingCues,
      changedInThisChunk: changed,
      totalChangedSoFar: totalChanged,
    })
  }

  callbacks.onEvent({ type: 'complete', cues: workingCues, totalChanged, ...(skipped > 0 && { skipped }) })
  return { cues: workingCues, totalChanged }
}
