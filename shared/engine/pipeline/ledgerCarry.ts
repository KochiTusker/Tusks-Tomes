// "Carry the ledger to the next session" (pipeline goal G7): the chronicle's
// glue to the saved ledgers (server/features/pipeline/routes/sessionLedgers.ts).
// What is read, what is saved and why is in shared/contracts/savedLedgers.ts;
// this file only fetches, makes the one starter call and saves.
//
// Nothing here throws for a missing or unreadable ledger: a run that cannot
// read one starts empty, as it does with the switch off, and a run that
// cannot save one is still finished. Only a cancelled run stops.

import {
  isSessionNumber,
  parseStarterReply,
  seedLines,
  starterLedgerPrompt,
  type LedgerSeed,
} from '../../contracts/savedLedgers.js'
import { singleRequest, type SingleRequestRoute } from './chunkedGenerate.js'
import { appFetch } from '../platform/runContext.js'

const BASE = '/api/session-ledgers'

/** What the run's ledger starts from, for its report. */
export type CarriedFrom = { kind: 'saved' | 'starter' | 'brief'; fromSession: number; lines: number }

export const canCarry = (campaign: string | undefined, sessionNumber: number | undefined): boolean =>
  !!campaign?.trim() && isSessionNumber(sessionNumber)

async function fetchSeed(campaign: string, sessionNumber: number): Promise<LedgerSeed> {
  try {
    const q = new URLSearchParams({ campaign, session: String(sessionNumber) })
    const res = await appFetch(`${BASE}/seed?${q}`)
    if (!res.ok) return { kind: 'none' }
    const body = (await res.json()) as LedgerSeed
    return body && typeof body === 'object' && 'kind' in body ? body : { kind: 'none' }
  } catch {
    return { kind: 'none' }
  }
}

/** Save (replace) one session's ledger. Logged, never thrown. */
export async function saveLedger(
  campaign: string,
  sessionNumber: number,
  kind: 'run' | 'starter',
  lines: readonly string[],
): Promise<void> {
  if (!lines.length) return
  try {
    const res = await appFetch(BASE, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ campaign, sessionNumber, kind, lines }),
    })
    if (!res.ok) console.warn(`[ledgerCarry] saving the ledger failed: HTTP ${res.status}`)
  } catch (err) {
    console.warn('[ledgerCarry] saving the ledger failed:', err)
  }
}

/** One call: the session before's condensed chronicle as a starter ledger.
 *  Its catch-up points as they are when the call gives nothing usable. */
async function buildStarter(seed: Extract<LedgerSeed, { kind: 'brief' }>, route: SingleRequestRoute): Promise<{ lines: string[]; fromAi: boolean }> {
  // The chronicle's own connection and model. A refused or failed reply leaves
  // nothing to parse, so the catch-up points are used.
  const reply = await singleRequest({
    prompt: starterLedgerPrompt(seed),
    route,
    label: 'Phase 3 (Chronicle) — starter ledger',
    failedEvent: 'starter_ledger_failed',
    maxOutputTokens: 1_024,
  })
  const lines = parseStarterReply(reply)
  return lines.length ? { lines, fromAi: true } : { lines: seed.bulletPoints, fromAi: false }
}

/** The labelled lines session `sessionNumber`'s ledger starts with, and where
 *  they came from. A starter that was built is saved for the session before,
 *  so the call is made once. */
export async function seedForRun(
  campaign: string,
  sessionNumber: number,
  route: SingleRequestRoute,
): Promise<{ seed: string[]; from: CarriedFrom | null }> {
  const found = await fetchSeed(campaign, sessionNumber)
  if (found.kind === 'saved') {
    const seed = seedLines(found.fromSession, found.lines)
    return { seed, from: { kind: 'saved', fromSession: found.fromSession, lines: seed.length } }
  }
  if (found.kind === 'brief') {
    const starter = await buildStarter(found, route)
    if (starter.fromAi) await saveLedger(campaign, found.fromSession, 'starter', starter.lines)
    const seed = seedLines(found.fromSession, starter.lines)
    return { seed, from: { kind: starter.fromAi ? 'starter' : 'brief', fromSession: found.fromSession, lines: seed.length } }
  }
  return { seed: [], from: null }
}
