// What a yes to having an AI read each new session covers: whose keys pay for
// it, and about how much. The page asks and shows by it, the server reads by it.

/** `-repairs`: only what another AI, or a free key, could not do. */
export const PAYERS = ['gemini', 'openrouter', 'gemini-repairs', 'openrouter-repairs'] as const
export type Payer = (typeof PAYERS)[number]

/** `usd`: for a session of the usual length, so that two can be compared. */
export type ReadingPrice = { paidBy: Payer[]; usd: number }

/** What a session costs may differ this much before Tomes asks again. */
const TIMES_DEARER = 2
const AND_AT_LEAST_USD = 0.05

/** The yes as it is saved in Settings. */
export const yesIn = (saved: Record<string, unknown> | null): ReadingPrice => ({
  paidBy: PAYERS.filter((p) => Array.isArray(saved?.wrappedReadsPaidBy) && saved.wrappedReadsPaidBy.includes(p)),
  usd: typeof saved?.wrappedReadsUsd === 'number' && saved.wrappedReadsUsd > 0 && Number.isFinite(saved.wrappedReadsUsd) ? saved.wrappedReadsUsd : 0,
})

/** Why the yes does not cover this, or null. A yes to a key covers its repairs,
 *  never the other way round. */
export function notCovered(yes: ReadingPrice, now: ReadingPrice): 'charges' | 'dearer' | null {
  const pays = (p: Payer) => yes.paidBy.includes(p) || yes.paidBy.includes(p.replace('-repairs', '') as Payer)
  if (!now.paidBy.every(pays)) return 'charges'
  return now.usd > yes.usd * TIMES_DEARER && now.usd - yes.usd > AND_AT_LEAST_USD - 1e-9 ? 'dearer' : null
}
