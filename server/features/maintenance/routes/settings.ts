// User-tunable runtime settings persisted in {configDir}/settings.json.
//
// Each field is a small, narrow choice that affects how some server
// subsystem behaves — currently just the updater's git remote. The shape
// is a single shallow object so callers can fetch/update without an
// explosion of per-feature endpoints. Anything that's already in its
// own file (glossary, routing, profiles, etc.) stays there — this is
// purely for cross-cutting toggles that don't fit those buckets.
//
// Validation: every field has a closed union of legal values. A
// hand-edited settings.json or a malicious POST gets each unknown value
// snapped back to the safe default. The updater specifically must never
// see an arbitrary string here — that string ends up as a git remote
// name, and a bogus name would bubble up as a git error to the user.

import express, { type Router } from 'express'
import { settingsFile, writeJson } from '../../../platform/appData.js'
import { keepDamagedCopy, parseJsonObject, readSavedFile, watchSavedFile } from '../../../platform/savedFile.js'
import { coerceAutoUpdateModelList } from '../../../platform/modelListSetting.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import type { SavedFileProblem } from '../../../../shared/contracts/savedFileProblem.js'
import { coerceContentChoices, type ContentChoices } from '../../../../shared/engine/guardrails/contentChoices.js'
import { NO_HUMOUR_TASTE, coerceHumourTaste, type HumourTaste } from '../../../../shared/contracts/humourTaste.js'
import { yesIn, type Payer } from '../../../../shared/wrapped/readingYes.js'

export type UpdaterRemote = 'origin' | 'dev'

export type Settings = {
  /** Which git remote the in-app updater pulls from.
   *  - "origin" (default): the public Tusks-Tomes repo on a normal user
   *    install (or whatever the local clone calls origin).
   *  - "dev": a remote literally named `dev`, added locally with
   *    `git remote add dev <url>`
   *    before flipping this. The toggle is gated behind a 5-tap unlock
   *    in the dashboard so casual users don't stumble onto it.
   *
   *  The toggle is UX. The real security boundary is GitHub auth — a
   *  user without credentials for it gets a 404 from `git pull dev`
   *  even if they flip the setting. */
  updaterRemote: UpdaterRemote
  /** Phase A: Gemini thinking-budget toggle for the grounding phase.
   *  When true, Phase 1 grounding calls are sent with thinkingBudget: 0,
   *  which disables Gemini's internal reasoning mode. Grounding is a
   *  mechanical phase (substitute lore names) that doesn't benefit from
   *  thinking — disabling it cuts ~10-15% off the Phase 1 token bill
   *  without affecting grounding accuracy in any measurable way.
   *
   *  Default: false (existing behaviour preserved). User opts in to
   *  save cost; any observed regression rolls back via the same toggle.
   *
   *  Phase 3 (chronicle) is NOT controlled by this — it's hardcoded to
   *  keep thinking on so the toggle can never accidentally degrade
   *  chronicle voice quality. */
  disableThinkingOnGrounding: boolean
  /** Stage 1 opt-in (default false): when on, Phase 1 grounding uses the
   *  lore alias index to (a) inject canonical-name safe-replacements for
   *  any aliases that appear literally in the chunk, and (b) annotate
   *  the chunk with inline `[≈Name? NN%]` fuzzy hints for phonetic
   *  mishears that exact matching misses. Improves Flash grounding
   *  accuracy on names like "Morvan Vayne" mis-transcribed as "more
   *  than vain". Costs nothing extra; the model accepts or rejects each
   *  hint based on context. Toggle off if you ever observe wrong-name
   *  substitutions caused by an over-confident annotation. */
  phase1AliasHints: boolean
  /** Most one run may cost, in US dollars; 0 is no limit (default). Counts the
   *  dollars the meter records (billed or computed), so Claude Code, Codex and
   *  local runs never reach it. A run that reaches it pauses with its progress
   *  saved; raise the limit and Resume to carry on. */
  runSpendCapUsd: number
  /** Opt-in (default false): let Phase 4 reassemble fragmented quotes.
   *
   *  Craig/Whisper transcribes each player's track separately with
   *  `condition_on_previous_text=False`, so speech is cut into ~2s
   *  segments and punctuation/capitalisation resets at every cut. One
   *  spoken sentence therefore lands across several consecutive lines,
   *  often interleaved with another speaker's fragments. Phase 1 is
   *  required to preserve line breaks, so Phase 4 sees the shards and —
   *  bound by its "verbatim" rule — quotes them raw. That is where
   *  quotes like "came back with that" (the "I" is on the previous
   *  line) come from.
   *
   *  When ON, Phase 4 is told the source is fragmented and is allowed to
   *  rejoin a speaker's consecutive fragments and restore sentence
   *  punctuation/capitalisation. Words may not be added, dropped, or
   *  changed.
   *
   *  Measured on Session 29 (two 30k chunks, 5 runs/arm, blind LLM
   *  judge): grammatically-complete quote turns rose 70% -> 93% and
   *  truncated turns fell 25% -> 5%, at unchanged quote volume. The
   *  trade-off is fidelity — turns whose words appear contiguously in
   *  the source fell 100% -> ~83%, because the model also silently drops
   *  disfluencies ("stunning a strike" -> "stunning strike") and, rarely,
   *  substitutes a word. Default OFF per the project rule that anything
   *  which can regress output ships opt-in. */
  reassembleQuotes: boolean
  /** Opt-in (default false): retrieve only the lore the chronicle actually
   *  references for Phase 6 (condense), instead of shipping the whole vault.
   *
   *  Phase 6 is the ONLY cloud phase handed the full KB — Phase 3 sends no
   *  lore at all, and Phases 1/2/4 send `compactKb`. On the reference vault
   *  that is ~2.13 MB / ~557k tokens per call, spent condensing a chronicle
   *  that is already written.
   *
   *  Retrieval is vault-agnostic: it keys off note titles, frontmatter
   *  aliases and inbound reference counts, never folder names, so it works
   *  on any vault layout with or without the mapping pass. Measured on
   *  Session 29: 2,228,864 -> 176,196 chars (-92%) with 17/17 referenced
   *  entities still present. Any note named in the text is always included,
   *  so this cannot silently drop grounding. */
  retrieveVaultKb: boolean
  /** Opt-in (default false): "Skip unchanged chunks". Every model call's
   *  reply is saved under a hash of its whole request, and a later run that
   *  would send the identical request uses the saved reply instead of asking
   *  again (shared/contracts/chunkReplies.ts). A re-run of an unchanged
   *  session then costs nothing; an edit re-runs only the chunks it changes
   *  and what reads them. Off by default until real runs prove it: with it
   *  on, re-running to get a different wording returns the same wording. */
  reuseChunkReplies: boolean
  /** Opt-in (default false): "Cache the lore on Claude Code" (pipeline goal
   *  G3). The part of each prompt that is the same for every chunk of a phase
   *  (framing, instructions, lore) is sent as an addition to Claude Code's
   *  system prompt, which the CLI caches, instead of inside the user turn,
   *  which it does not. The words and their order are unchanged. Off until a
   *  real two-chunk run shows chunk 2 reading the lore from the cache. */
  claudeCodeCacheLore: boolean
  /** Opt-in (default false): "Send lore as cards" (pipeline goal G4). Each
   *  chronicle chunk is sent a short card for each character, place or thing
   *  it names (and the chunk before named), and the relationships the lore
   *  states between two of them, instead of the whole lore; the audit adds a
   *  question for each name the lore lacks that sounds like one it has. Off
   *  until the comparison run (G8) shows no loss of accuracy. */
  loreCards: boolean
  /** Opt-in (default false): "Keep a session ledger" (pipeline goal G5). The
   *  audit also lists a few listener's questions per part; the chronicle
   *  answers them by code from bounded sources and keeps a short ledger of
   *  what the session has settled, asks the writer for a two-line "where we
   *  are" note (removed before saving), and cuts its parts at scene breaks.
   *  Off until the comparison run (G8) shows no loss of accuracy. */
  sessionLedger: boolean
  /** Opt-in (default false): "Carry the ledger to the next session" (pipeline
   *  goal G7). With the session ledger on, a finished run saves what it
   *  settled for its campaign and session, and the next session's run starts
   *  from it (or from the session before's condensed chronicle). */
  carryLedger: boolean
  /** "Check questions against the whole session": one last request reads the
   *  audit's questions together before the DM is asked. Default off. */
  wholeSessionQuestions: boolean
  /** "Run prep steps side by side" (pipeline goal G6). Default ON: the same
   *  requests, sooner. */
  parallelPrep: boolean
  /** Show "Dice from Foundry" under Saved chronicles (experimental). A run
   *  never reads it. */
  sessionRolls: boolean
  /** Show Campaign Wrapped: what a campaign's saved sessions add up to
   *  (experimental). A run never reads it. */
  campaignWrapped: boolean
  /** Whether an AI reads each new session for Campaign Wrapped by itself once
   *  its chronicle is saved. Null: nobody has answered yet, so none is read. */
  wrappedReads: boolean | null
  /** Whose keys that yes covers: the cost named these. Reading that would be
   *  charged to another one is asked about again. */
  wrappedReadsPaidBy: Payer[]
  /** About what it cost for a session of the usual length when they did. */
  wrappedReadsUsd: number
  /** The chronicle Campaign Wrapped was offered beside, as it is offered once;
   *  'answered' after either answer. Null: not offered yet. */
  wrappedOffer: string | null
  /** The link with Tusk's Vault. null until somebody chooses: then it is on
   *  where a Vault is found, and off where none is. */
  vaultLink: boolean | null
  /** "What do you find funny?": steers which moments Extras prefers. Blank
   *  (default) sends Extras nothing extra. */
  humour: HumourTaste
  /** What the AI may write, and who redoes a part Claude Code refuses. null
   *  until somebody chooses. */
  contentChoices: ContentChoices | null
  /** "Players' real names": keep them beside the characters' in what a
   *  finished session shows and exports. Off (default) leaves them out. */
  sharePlayerNames: boolean
  /** Keep every saved session as an Obsidian note in the Output folder too.
   *  Default ON: it asks the AI for nothing. */
  sessionNotes: boolean
  /** Keep a copy of the notes folder in the backup folder too. Default OFF: it
   *  may be large, and it is the person's own. */
  copyNotes: boolean
  /** "Keep runs going when the page closes": the server runs a chronicle
   *  itself (server/features/server-runs/), so it goes on with every page closed. */
  serverRuns: boolean
  /** Default ON. Whether the server may fetch OpenRouter's public model list
   *  (and its provider data policies) on its own, at most once a day. When
   *  OFF no request is made to openrouter.ai unless the user presses the
   *  re-check button; whatever list is saved keeps being used however old.
   *  Feeds cost estimates, chunk sizing, output limits and the model picker. */
  autoUpdateModelList: boolean
  /** Subscription tier of the user's Claude Code plan. Set manually on the
   *  routing preset panel — the CLI exposes no non-interactive way to query
   *  it (verified against docs + issue tracker 2026-08; open feature
   *  requests #21943 / #44328). Feeds the usage-hint copy on
   *  subscription-backed routing presets; nothing routing-critical reads
   *  it. 'unknown' = never asked / user skipped. */
  claudeCodePlan: 'unknown' | 'pro' | 'max5x' | 'max20x'
  /** Subscription tier of the user's ChatGPT (Codex) plan. Same manual-
   *  capture story as claudeCodePlan — no programmatic probe exists. */
  codexPlan: 'unknown' | 'plus' | 'pro'
  /** Stage 4: per-phase thinking-budget overrides. undefined keeps the
   *  legacy default for that phase. Phase 3 is intentionally absent —
   *  it's hardcoded to always have thinking on (voice protection). */
  perPhaseThinking: {
    phase4?: boolean
    phase6?: boolean
  }
  /** Dev-only test mode for cheap end-to-end pipeline runs. When
   *  enabled, the raw transcript is truncated at the last line-break
   *  before `maxChars` BEFORE Phase 1 sees it. The whole pipeline
   *  (Phase 1 → 2 → 3 → 4 → 6) then runs on the truncated content, so
   *  the user can verify everything works without paying for a full
   *  multi-hundred-KB session.
   *
   *  Defaults: { enabled: false, maxChars: 24000 }. 24KB ≈ ~3 chunks
   *  on Free Flash, ~1 chunk on Paid Pro — enough to exercise every
   *  phase with bounded cost.
   *
   *  The Settings UI surfaces this card ONLY when the user has the
   *  session-local dev mode unlocked (5-tap on the coat-of-arms in
   *  App.tsx). The setting itself persists so the user doesn't have to
   *  re-toggle every session; the card visibility gate exists so a
   *  non-dev user can never accidentally enable test-mode truncation. */
  devTestMode: {
    enabled: boolean
    maxChars: number
  }
}

export const DEFAULT_SETTINGS: Settings = {
  updaterRemote: 'origin',
  disableThinkingOnGrounding: false,
  phase1AliasHints: false,
  runSpendCapUsd: 0,
  reassembleQuotes: false,
  retrieveVaultKb: false,
  reuseChunkReplies: false,
  claudeCodeCacheLore: false,
  loreCards: false,
  sessionLedger: false,
  carryLedger: false,
  wholeSessionQuestions: false,
  parallelPrep: true,
  sessionRolls: false,
  campaignWrapped: false,
  wrappedReads: null,
  wrappedReadsPaidBy: [],
  wrappedReadsUsd: 0,
  wrappedOffer: null,
  vaultLink: null,
  humour: NO_HUMOUR_TASTE,
  contentChoices: null,
  sharePlayerNames: false,
  sessionNotes: true,
  copyNotes: false,
  serverRuns: true,
  autoUpdateModelList: true,
  claudeCodePlan: 'unknown',
  codexPlan: 'unknown',
  perPhaseThinking: {},
  devTestMode: { enabled: false, maxChars: 24000 },
}

function coerce(raw: unknown): Settings {
  const obj = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {})
  // The `=== 'dev' ? 'dev' : 'origin'` shape deliberately rejects any
  // unknown value so git is never invoked with an arbitrary string.
  const updaterRemote: UpdaterRemote = obj.updaterRemote === 'dev' ? 'dev' : 'origin'
  // Boolean toggle — strict === true so a hand-edited "yes" / 1 / etc.
  // falls back to the safe-default OFF.
  const disableThinkingOnGrounding = obj.disableThinkingOnGrounding === true
  const phase1AliasHints = obj.phase1AliasHints === true
  // A limit must be a finite number of at least one cent; anything else (a
  // hand-edited string, a negative, NaN) means no limit rather than a wrong one.
  const runSpendCapUsd =
    typeof obj.runSpendCapUsd === 'number' && Number.isFinite(obj.runSpendCapUsd) && obj.runSpendCapUsd >= 0.01
      ? Math.round(Math.min(obj.runSpendCapUsd, 100000) * 100) / 100
      : 0
  const reassembleQuotes = obj.reassembleQuotes === true
  const retrieveVaultKb = obj.retrieveVaultKb === true
  const reuseChunkReplies = obj.reuseChunkReplies === true
  const claudeCodeCacheLore = obj.claudeCodeCacheLore === true
  const loreCards = obj.loreCards === true
  const sessionLedger = obj.sessionLedger === true
  const carryLedger = obj.carryLedger === true
  const wholeSessionQuestions = obj.wholeSessionQuestions === true
  const sessionRolls = obj.sessionRolls === true
  const campaignWrapped = obj.campaignWrapped === true
  // A yes ends with the add-on, whoever switched that off; a no stays.
  const wrappedReads = obj.wrappedReads === false || (obj.wrappedReads === true && campaignWrapped) ? obj.wrappedReads : null
  const { paidBy: wrappedReadsPaidBy, usd: wrappedReadsUsd } = yesIn(wrappedReads ? obj : null)
  const wrappedOffer = typeof obj.wrappedOffer === 'string' && obj.wrappedOffer.length <= 100 ? obj.wrappedOffer : null
  const vaultLink = typeof obj.vaultLink === 'boolean' ? obj.vaultLink : null
  // Default ON, these: only an explicit false turns one off.
  const parallelPrep = obj.parallelPrep !== false
  const serverRuns = obj.serverRuns !== false
  const autoUpdateModelList = coerceAutoUpdateModelList(obj)
  // Closed unions — an unrecognised value snaps back to 'unknown'.
  const claudeCodePlan =
    obj.claudeCodePlan === 'pro' || obj.claudeCodePlan === 'max5x' || obj.claudeCodePlan === 'max20x'
      ? obj.claudeCodePlan
      : 'unknown'
  const codexPlan = obj.codexPlan === 'plus' || obj.codexPlan === 'pro' ? obj.codexPlan : 'unknown'
  // perPhaseThinking: object with optional boolean entries. Strict ===
  // true/false coercion so a stray "yes" or 1 falls back to undefined
  // (which then triggers the legacy default for that phase).
  const rawPpt = (obj.perPhaseThinking && typeof obj.perPhaseThinking === 'object'
    ? (obj.perPhaseThinking as Record<string, unknown>)
    : {})
  const coerceBool = (v: unknown): boolean | undefined =>
    v === true ? true : v === false ? false : undefined
  const perPhaseThinking = {
    ...(coerceBool(rawPpt.phase4) !== undefined ? { phase4: coerceBool(rawPpt.phase4)! } : {}),
    ...(coerceBool(rawPpt.phase6) !== undefined ? { phase6: coerceBool(rawPpt.phase6)! } : {}),
  }
  // devTestMode: nested object. Coerce each field; unknown shapes fall
  // back to the safe defaults. Cap maxChars to a sensible band so a
  // typo can't accidentally request a 10MB pipeline run.
  const rawDtm = (obj.devTestMode && typeof obj.devTestMode === 'object'
    ? (obj.devTestMode as Record<string, unknown>)
    : {})
  const dtmEnabled = rawDtm.enabled === true
  const rawMax = typeof rawDtm.maxChars === 'number' ? rawDtm.maxChars : DEFAULT_SETTINGS.devTestMode.maxChars
  const dtmMaxChars = Math.max(1000, Math.min(200000, Math.floor(rawMax)))
  return {
    updaterRemote,
    disableThinkingOnGrounding,
    phase1AliasHints,
    runSpendCapUsd,
    reassembleQuotes,
    retrieveVaultKb,
    reuseChunkReplies,
    claudeCodeCacheLore,
    loreCards,
    sessionLedger,
    carryLedger,
    wholeSessionQuestions,
    parallelPrep,
    sessionRolls,
    campaignWrapped,
    wrappedReads,
    wrappedReadsPaidBy,
    wrappedReadsUsd,
    wrappedOffer,
    vaultLink,
    humour: coerceHumourTaste(obj.humour),
    contentChoices: coerceContentChoices(obj.contentChoices),
    sharePlayerNames: obj.sharePlayerNames === true,
    sessionNotes: obj.sessionNotes !== false,
    copyNotes: obj.copyNotes === true,
    serverRuns,
    autoUpdateModelList,
    claudeCodePlan,
    codexPlan,
    perPhaseThinking,
    devTestMode: { enabled: dtmEnabled, maxChars: dtmMaxChars },
  }
}

/** The settings in force, and why they are the defaults when the file on disk
 *  could not be used. */
async function loadSettings(): Promise<{ settings: Settings; problem?: SavedFileProblem }> {
  const saved = await readSavedFile(settingsFile(), parseJsonObject)
  if (saved.state === 'ok') return { settings: coerce(saved.value) }
  if (saved.state === 'missing') return { settings: coerce({}) }
  console.warn(`[api/settings] ${settingsFile()} is ${saved.state} (${saved.reason}), using defaults`)
  return { settings: coerce({}), problem: saved.state }
}

watchSavedFile('settings', { file: settingsFile, check: async () => (await loadSettings()).problem })

/** Never throws for a bad file: a hand-edited settings.json with a stray comma
 *  must not bring the updater down, which would block every in-app update. */
export async function readSettings(): Promise<Settings> {
  return (await loadSettings()).settings
}

/** Saves happen one at a time, and a read waits for them: two quick changes
 *  must not undo each other, and a run started right after one must see it. */
let saving: Promise<unknown> = Promise.resolve()

export async function writeSettings(patch: Partial<Settings>): Promise<Settings> {
  return (await queueSave(patch)).next
}

/** `problem` is what was wrong with the file this save replaced. It takes its
 *  place in the queue at once, so a read that arrives next waits for it. */
function queueSave(patch: Partial<Settings>): Promise<{ next: Settings; problem?: SavedFileProblem }> {
  const saved = saving.then(() => saveSettingsPatch(patch))
  saving = saved.catch(() => {})
  return saved
}

async function saveSettingsPatch(patch: Partial<Settings>): Promise<{ next: Settings; problem?: SavedFileProblem }> {
  const { settings: current, problem } = await loadSettings()
  if (problem === 'unreadable') {
    throw new Error(
      "Nothing was changed: Tomes can't open its settings file (settings.json) right now, and saving would " +
        'replace the settings in it. Close any program using the file, check Tomes may read it, then try again.',
    )
  }
  // A cost guard must not be switched off by a malformed value: an invalid
  // limit keeps the one already saved (0 is the explicit "no limit").
  const cap = patch.runSpendCapUsd
  if (cap !== undefined && !(typeof cap === 'number' && Number.isFinite(cap) && (cap === 0 || cap >= 0.01))) {
    patch = { ...patch, runSpendCapUsd: current.runSpendCapUsd }
  }
  const next = coerce({ ...current, ...patch })
  if (problem === 'damaged') {
    const kept = await keepDamagedCopy(settingsFile())
    console.warn(`[api/settings] kept the damaged settings file as ${kept} and started a new one`)
  }
  await writeJson(settingsFile(), next)
  // Switching back to public invalidates any active dev-mode session.
  // The user has to re-authenticate to come back to dev. Switching TO
  // dev does NOT auto-grant — the POST /dev-auth endpoint is the only
  // path to a true grant.
  if (next.updaterRemote === 'origin') {
    clearDevAuthSession()
  }
  return { next, problem }
}

// ----- Dev-mode session auth -----
//
// The persisted `updaterRemote` setting records the user's PREFERENCE
// (origin / dev). The in-memory `devAuthSession` flag below records
// whether the current process has been authenticated for dev-mode use
// in this session. The two are deliberately separate:
//
//   - The setting persists across restarts (so it doesn't
//     have to re-click "Switch to dev" every reboot).
//   - The session flag does NOT persist (it must be re-entered
//     their email each reboot to actually exercise dev mode).
//
// On boot, devAuthSession is false. If settings says "dev" but the
// session isn't granted, the updater falls back to the public remote
// and surfaces `devAuthRequired: true` in its status so the UI can
// prompt for re-entry.
//
// The typed email is NOT checked against anything — the gate is
// deliberate intent, not cryptographic proof. Real security lives at
// access control at the remote (unauthenticated
// fetches 404 regardless of what's typed here).

let devAuthSession = false

export function isDevAuthGranted(): boolean {
  return devAuthSession
}

export function clearDevAuthSession(): void {
  devAuthSession = false
}

/** Server-only resolver for the EFFECTIVE remote git operations should
 *  use this request. Combines the persisted setting with the session
 *  auth flag. Returns 'origin' whenever dev auth is missing. */
export async function effectiveUpdaterRemote(): Promise<UpdaterRemote> {
  const { updaterRemote } = await readSettings()
  return updaterRemote === 'dev' && devAuthSession ? 'dev' : 'origin'
}

/** True iff the user PREFERS dev mode (setting === 'dev') but the
 *  current session hasn't been authenticated yet. UI shows the email
 *  prompt when this is true. */
export async function isDevAuthRequired(): Promise<boolean> {
  const { updaterRemote } = await readSettings()
  return updaterRemote === 'dev' && !devAuthSession
}

export function settingsRouter(): Router {
  const router = express.Router()

  router.get('/', asyncRoute('api/settings GET', async (_req, res) => {
    await saving
    const { settings, problem } = await loadSettings()
    res.json(problem ? { ...settings, settingsProblem: problem } : settings)
  }))

  // Loopback-only: writes the `updaterRemote` field which feeds into
  // the updater subsystem. Symmetrical with /dev-auth* below — both
  // shape what the updater will do, so both should require host-only
  // access. A LAN visitor with TUSKS_LAN_WRITES=1 must NOT be able to
  // flip the persisted updater remote.
  router.post('/', loopbackOnly(), asyncRoute('api/settings POST', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Partial<Settings>
    const { next, problem } = await queueSave(body)
    // Cards already on screen still show the old file's values: say so, and
    // they read again.
    res.json(problem === 'damaged' ? { ...next, replacedDamagedFile: true } : next)
  }))

  // Dev-mode session auth. The body is { email: string }; we only
  // check that it's a non-empty trimmed string of plausible shape.
  // The value itself is NOT stored — only the in-memory grant flag
  // flips. Restart the server and the user must re-enter.
  //
  // On success the persisted `updaterRemote` setting is ALSO flipped
  // to 'dev' so the user's preference is remembered for next boot
  // (matching the "switch to dev means switch to dev" UX). The grant
  // itself still resets each session.
  //
  // Loopback-only: this unlocks pre-release builds; should never cross
  // trust boundaries. LAN visitors get 403 — same threat model as the
  // updater itself.
  router.post('/dev-auth', loopbackOnly(), asyncRoute('api/settings/dev-auth POST', async (req, res) => {
    const body = (req.body ?? {}) as { email?: unknown }
    const raw = typeof body.email === 'string' ? body.email.trim() : ''
    if (raw.length === 0) {
      return res.status(400).json({
        ok: false,
        error: 'Email is required to unlock dev mode for this session.',
      })
    }
    // Sanity bound: anything longer than RFC 5321's 254-char address
    // limit is almost certainly a paste accident; reject it so the
    // memory footprint stays tiny and the friction stays meaningful.
    if (raw.length > 254) {
      return res.status(400).json({ ok: false, error: 'Input too long for an email address.' })
    }
    // The deliberate-action gate. We don't compare to anything — the
    // real security is access control at the remote + your cached
    // credentials. Anyone who types something here still gets a 404
    // from `git fetch dev main` if they don't have access.
    devAuthSession = true
    const next = await writeSettings({ updaterRemote: 'dev' })
    res.json({ ok: true, ...next })
  }))

  // Explicit lock — clears the session grant without changing the
  // persisted preference. The UI uses this for a "lock dev mode"
  // button you can hit before stepping away from the machine.
  router.post('/dev-auth/lock', loopbackOnly(), asyncRoute('api/settings/dev-auth/lock POST', async (_req, res) => {
    clearDevAuthSession()
    res.json({ ok: true })
  }))

  return router
}

export { DEFAULT_SETTINGS as SETTINGS_DEFAULTS }
