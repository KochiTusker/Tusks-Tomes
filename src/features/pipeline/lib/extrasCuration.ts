// The last step of Phase 4: one look over every extra the chunks produced,
// quotes, jests and gore together, to decide what to keep.
//
// Each chunk is judged on its own, so the lists come back uneven: a moment
// near a boundary is reported twice, a jest describes the same bit as a
// quoted exchange, and a weak pick from a quiet chunk sits beside a great
// one from a busy chunk. A single pass that sees the whole set can drop the
// duplicates and the weak ones, which no per-chunk call can.
//
// The model returns only the ids of what to keep. Nothing it says is
// written into an entry, so curation can drop an entry but never alter a
// quote. Any failure keeps everything: curation may make the lists
// shorter, never make a run lose its extras.

import { tryParseJson } from './jsonExtract'
import type { ExtrasOutput, Quote } from '@/features/pipeline/lib/types'

/** Below this many entries there is nothing worth a model call. */
export const MIN_ENTRIES_TO_CURATE = 3

type Ids = { quotes: string[]; jests: string[]; gore: string[] }

function idsFor(extras: ExtrasOutput): Ids {
  return {
    quotes: extras.quotes.map((_, i) => `Q${i + 1}`),
    jests: extras.jests.map((_, i) => `J${i + 1}`),
    gore: extras.gore.map((_, i) => `G${i + 1}`),
  }
}

export function countExtras(extras: ExtrasOutput): number {
  return extras.quotes.length + extras.jests.length + extras.gore.length
}

function quoteText(q: Quote): string {
  const body = q.exchange?.length
    ? q.exchange.map((t) => `${t.speaker}: "${t.line}"`).join(' / ')
    : `${q.speaker}: "${q.line}"`
  return q.context ? `${body} (context: ${q.context})` : body
}

/** The numbered list the curation prompt reads. */
export function formatExtrasForCuration(extras: ExtrasOutput): string {
  const ids = idsFor(extras)
  const lines: string[] = []
  extras.quotes.forEach((q, i) => {
    const shape = q.exchange?.length ? `exchange of ${q.exchange.length} turns` : 'single line'
    lines.push(`${ids.quotes[i]} [quote, ${q.kind ?? 'funny'}, ${shape}] ${quoteText(q)}`)
  })
  extras.jests.forEach((j, i) => lines.push(`${ids.jests[i]} [jest] ${j}`))
  extras.gore.forEach((g, i) => lines.push(`${ids.gore[i]} [gore] ${g}`))
  return lines.join('\n')
}

/**
 * Keep the entries whose ids the model returned, in their original order.
 * An unreadable answer, or one that would keep nothing at all, keeps
 * everything instead.
 */
export function applyCuration(extras: ExtrasOutput, responseText: string): { extras: ExtrasOutput; dropped: number } {
  const parsed = tryParseJson<{ keep?: unknown }>(responseText, '{')
  if (!parsed || !Array.isArray(parsed.keep)) return { extras, dropped: 0 }
  const keep = new Set(parsed.keep.filter((k): k is string => typeof k === 'string').map((k) => k.trim().toUpperCase()))
  const ids = idsFor(extras)
  const curated: ExtrasOutput = {
    quotes: extras.quotes.filter((_, i) => keep.has(ids.quotes[i])),
    jests: extras.jests.filter((_, i) => keep.has(ids.jests[i])),
    gore: extras.gore.filter((_, i) => keep.has(ids.gore[i])),
  }
  const kept = countExtras(curated)
  if (kept === 0) return { extras, dropped: 0 }
  return { extras: curated, dropped: countExtras(extras) - kept }
}
