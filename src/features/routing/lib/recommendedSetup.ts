// Planning logic for the Recommended Setup wizard.
//
// Kept as pure functions, separate from the dialog, for one reason: this is
// the part that can quietly destroy a user's configuration. The wizard
// installs add-ons, and REPLACES the per-phase routing document. A
// bug that silently clobbers a carefully-tuned routing setup is far worse than
// a bug that renders a step wrong, so the decision layer is testable in
// isolation and the React layer stays a thin renderer over it.
//
// The contract the UI relies on:
//   buildSetupPlan(current, answers) -> a list of steps, each with an explicit
//   before/after. Nothing in it is applied until the user confirms the plan (a
//   new key is saved before this, when the wizard has tried it), and
//   steps already in the desired state come back `skipped` rather than being
//   silently re-applied.
//
// One API key is enough: OpenRouter (offered first) or paid Gemini. The routing
// for each is the one the project's own testing converged on (see
// budgetMode.ts). A subscription CLI, when there is one, takes the mechanical
// phases either way, or every phase when no key is wanted.

import {
  buildFreeSubscriptionPerPhase,
  buildGeminiCaptionRoutePerPhase,
  geminiSavingPct,
  buildGeminiMeasuredHybridPerPhase,
  buildMeasuredHybridSubPerPhase,
  buildOpenRouterBestPerPhase,
  buildOpenRouterHybridPerPhase,
  FREE_SUBSCRIPTION_SAVING_PCT,
  OPENROUTER_BEST_SAVING_PCT,
  OPENROUTER_HYBRID_SAVING_PCT,
  type SubscriptionTarget,
} from '@/features/routing/lib/budgetMode'
import { placeName } from '@/platform/lib/look'
import type { RoutingDocument } from '@shared/engine/routing/routing'

/** One subscription CLI as reported by GET /api/system/cli-detect. */
export type CliProbe = {
  installed: boolean
  version: string | null
  authenticated: boolean
  loaded: boolean
  /** The check could not run: `installed: false` then means "could not look". */
  probeFailed?: string
}

export type CliDetect = {
  claudeCode: CliProbe
  codex: CliProbe
  restartRequired: boolean
}

/** The two services whose key the wizard can set up. */
export type KeyProvider = 'openrouter' | 'gemini'

export const KEY_LABEL: Record<KeyProvider, string> = {
  openrouter: 'OpenRouter',
  gemini: 'paid Gemini',
}

/** Everything the planner reads. Assembled by the wizard from the existing
 *  endpoints; passed in whole so the planner does no fetching itself. */
export type CurrentSetup = {
  /** Is a paid Gemini key already stored in the keystore? */
  geminiConfigured: boolean
  /** Is an OpenRouter key already stored? */
  openrouterConfigured: boolean
  routing: RoutingDocument | null
  /** addon name -> installed/ready. */
  addonsReady: Record<string, boolean>
  cli: CliDetect
  /** The spending limit for one run in US dollars; 0 when none is set. */
  spendLimitUsd?: number
  /** The Input folder in use now ('' when none), so the plan can say what it
   *  replaces and skip a step that would change nothing. */
  inputFolder?: string
  /** How to show that folder: its name on the user's computer when the server
   *  knows one (a mounted folder), else the path itself. */
  inputFolderLabel?: string
  gpu: { detected: boolean; name?: string; vramGb?: number; driver?: string; driverOk?: boolean }
  /** Optional: the python the Whisper installer would use. Absent when the
   *  system probe failed — treated as "could not check", never as a pass
   *  or a fail. */
  python?: { found: boolean; version: string | null; supported: boolean }
}

export type SetupAnswers = {
  /** Whose key writes the chronicle, or `plan`: no key, the subscription does it all. */
  provider: KeyProvider | 'plan'
  /** Install the Whisper sidecar (~1.5 GB venv). */
  installWhisper: boolean
  /** Explicit acknowledgement that CPU-only transcription takes hours.
   *  Required before Whisper installs on a machine with no dedicated GPU —
   *  otherwise the most common first experience is a "broken" 3-hour wait. */
  acceptedCpuWhisper: boolean
  /** Which subscription CLI to route the mechanical phases through. */
  subscription: SubscriptionTarget | 'none'
  /** Absolute path to the folder to read as the Input folder (an Obsidian
   *  vault or any folder of notes), or null to skip lore grounding. */
  vaultPath: string | null
  /** How to show that folder: its name, where the path means nothing to the user. */
  vaultLabel?: string | null
}

export type PlanStepKind = 'key' | 'addon' | 'routing' | 'vault'

export type PlanStep = {
  id: string
  kind: PlanStepKind
  label: string
  /** What the wizard will actually do, in plain language. */
  detail: string
  before: string
  after: string
  /** Already in the desired state — shown greyed, not applied. */
  skipped: boolean
}

export type SetupPlan = {
  steps: PlanStep[]
  /** Blocking problems: the plan cannot be applied until these are resolved. */
  blockers: string[]
  /** Non-blocking things the user should know before confirming. */
  warnings: string[]
  /** True when applying the plan needs a server restart to take effect. */
  restartRequired: boolean
  /** Rough saving vs the Maximum Quality baseline, for the summary line. */
  savingPct: number
  /** Which AI does each step once applied. */
  perPhase: NonNullable<RoutingDocument['perPhase']>
}

export const WHISPER_ADDON = 'audio-addon'

/** Which add-on backs a subscription target. */
const SUB_LABEL: Record<SubscriptionTarget, string> = {
  claudeCode: 'Claude Code',
  codex: 'Codex',
}

/** Pick the subscription the wizard should offer by default: one that is both
 *  installed AND logged in. Claude Code wins ties only because it is the arm
 *  that has actually been validated end-to-end. Returns 'none' when neither
 *  is usable, so the wizard never proposes a provider that will 401. */
export function detectBestSubscription(cli: CliDetect): SubscriptionTarget | 'none' {
  if (cli.claudeCode.installed && cli.claudeCode.authenticated) return 'claudeCode'
  if (cli.codex.installed && cli.codex.authenticated) return 'codex'
  return 'none'
}

/** Offered on a computer with no graphics card. Nothing is sent anywhere
 *  unless it is picked. */
export const cloudTranscriptionOffer = (): string =>
  'With no graphics card, turning recordings into text on this computer is slow. Cloud transcription is ' +
  `much faster: you can choose it under ${placeName('transcription')}. It is paid with an OpenRouter key, ` +
  'and sends the speech off this computer. Nothing changes unless you choose it.'

/** OpenRouter, unless the only key already here is a Gemini one. */
export function defaultKeyProvider(
  current: Pick<CurrentSetup, 'geminiConfigured' | 'openrouterConfigured'>,
): KeyProvider {
  return current.geminiConfigured && !current.openrouterConfigured ? 'gemini' : 'openrouter'
}

export function keyStored(current: CurrentSetup, provider: KeyProvider): boolean {
  return provider === 'gemini' ? current.geminiConfigured : current.openrouterConfigured
}

/** Human summary of one CLI's state, used for the "we detected…" line. */
export function describeCli(name: SubscriptionTarget, probe: CliProbe): string {
  const label = SUB_LABEL[name]
  if (probe.probeFailed) return `${label}: couldn't check (${probe.probeFailed})`
  if (!probe.installed) return `${label}: not set up yet`
  if (!probe.authenticated) {
    // Never "signed out": detection is a credentials-file presence check, not
    // an authoritative auth query.
    return `${label}: no sign-in found`
  }
  return `${label}: signed in`
}

function describeRouting(routing: RoutingDocument | null): string {
  const perPhase = routing?.perPhase
  if (!perPhase || Object.keys(perPhase).length === 0) {
    return routing?.lastSelectedProvider
      ? `${routing.lastSelectedProvider} for every step`
      : 'nothing chosen yet'
  }
  const providers = new Set<string>()
  for (const entry of Object.values(perPhase)) {
    if (!entry) continue
    providers.add(entry.target === 'local' ? 'local' : (entry.cloudProvider ?? 'inherit'))
  }
  return `your own choice of AI for each step (${[...providers].sort().join(' + ')})`
}

/** Deep-equality over the routing shape we care about. Used to mark the
 *  routing step `skipped` when the user is already on the recommended config,
 *  so re-running the wizard is a no-op rather than a pointless rewrite. */
function sameRouting(
  a: RoutingDocument['perPhase'] | undefined,
  b: RoutingDocument['perPhase'] | undefined,
): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/**
 * Compute the recommended per-phase routing for the chosen subscription.
 * Exported so the wizard can preview it and tests can pin it.
 */
export function recommendedRouting(
  subscription: SubscriptionTarget | 'none',
  opts: { localTranscription?: boolean; provider?: SetupAnswers['provider'] } = {},
): { perPhase: NonNullable<RoutingDocument['perPhase']>; savingPct: number; label: string } {
  if (opts.provider === 'plan' && subscription !== 'none') {
    return {
      perPhase: buildFreeSubscriptionPerPhase(subscription),
      savingPct: FREE_SUBSCRIPTION_SAVING_PCT,
      label: `${SUB_LABEL[subscription]} on every step`,
    }
  }
  if (opts.provider === 'openrouter') {
    return subscription === 'none'
      ? {
          perPhase: buildOpenRouterBestPerPhase(),
          savingPct: OPENROUTER_BEST_SAVING_PCT,
          label: 'OpenRouter on every step, each on the model that tested best for it',
        }
      : {
          perPhase: buildOpenRouterHybridPerPhase(subscription),
          savingPct: OPENROUTER_HYBRID_SAVING_PCT,
          label: `${SUB_LABEL[subscription]} to check names and ask questions, OpenRouter to write`,
        }
  }
  // No local transcription means YouTube captions, which carry no speaker
  // labels — so the model has to infer who spoke and ask when it can't. That
  // is a Pro-tier job, and it outranks the cost presets: a cheap run that
  // silently misattributes half the dialogue isn't a saving.
  if (opts.localTranscription === false) {
    const perPhase = buildGeminiCaptionRoutePerPhase()
    return {
      perPhase,
      savingPct: geminiSavingPct(perPhase),
      label: 'Gemini Pro to check names, ask questions, write and condense; Flash for the extras',
    }
  }
  if (subscription === 'none') {
    // No subscription: the best measured Gemini-only configuration.
    const perPhase = buildGeminiMeasuredHybridPerPhase('gemini') ?? {}
    return {
      perPhase,
      savingPct: geminiSavingPct(perPhase),
      label: 'Latest paid Gemini Flash on every step (thinking on)',
    }
  }
  const perPhase = buildMeasuredHybridSubPerPhase(subscription)
  return {
    perPhase,
    savingPct: geminiSavingPct(perPhase),
    label: `${SUB_LABEL[subscription]} to check names and ask questions, paid Gemini Flash to write`,
  }
}

/**
 * Build the change plan. Pure: reads `current`, returns what *would* happen.
 *
 * Every step carries before/after so the confirm screen can show a real diff
 * rather than a vague "this will configure things for you".
 */
export function buildSetupPlan(current: CurrentSetup, answers: SetupAnswers): SetupPlan {
  const steps: PlanStep[] = []
  const blockers: string[] = []
  const warnings: string[] = []

  // --- API key --------------------------------------------------------------
  const { provider } = answers
  const name = provider === 'plan' ? '' : KEY_LABEL[provider]
  const stored = provider !== 'plan' && keyStored(current, provider)
  if (provider === 'plan') {
    if (answers.subscription === 'none') {
      blockers.push('Choose Claude Code or Codex to do every step, or go back and paste a key.')
    } else {
      warnings.push(
        `${SUB_LABEL[answers.subscription]} does every step on the plan you already pay for. In our tests it asked ` +
          'fewer questions and picked weaker quotes and funny moments than with a key. You can add a key at any time.',
      )
    }
  } else if (stored) {
    steps.push({
      id: 'api-key',
      kind: 'key',
      label: `${name[0].toUpperCase()}${name.slice(1)} API key`,
      detail: 'Saved, and kept encrypted on this computer.',
      before: 'key stored',
      after: 'unchanged',
      skipped: true,
    })
  } else {
    // The writing runs on this key, so without it there is nothing
    // coherent to apply.
    blockers.push(
      provider === 'openrouter'
        ? 'An OpenRouter API key is required: it writes the chronicle. Go back and paste one, or choose Gemini.'
        : 'A paid Gemini API key is required: it writes the chronicle. Go back and paste one, or choose OpenRouter.',
    )
  }

  // --- Subscription ---------------------------------------------------------
  const sub = answers.subscription
  if (sub !== 'none') {
    const probe = sub === 'claudeCode' ? current.cli.claudeCode : current.cli.codex

    if (!probe.installed) {
      blockers.push(
        `${SUB_LABEL[sub]} isn't set up yet. Go back to it and press Sign in, or choose to use your API key for everything.`,
      )
    } else if (!probe.authenticated) {
      blockers.push(
        `${SUB_LABEL[sub]} isn't signed in yet. Go back to it and press Sign in, or choose to use your API key for everything.`,
      )
    }

    // No enable step: the CLI bridge is part of the app. Detection (above)
    // is the only gate — if the CLI is installed and signed in, routing to
    // it just works.
  } else if (provider !== 'plan') {
    // The cheaper path exists and they aren't taking it — say so once, plainly.
    const available = detectBestSubscription(current.cli)
    if (available !== 'none') {
      warnings.push(
        `${SUB_LABEL[available]} is installed and signed in on this machine. Using it for the checking ` +
          `steps would use allowance you already pay for instead of per-token API credit — ` +
          `roughly ${recommendedRouting(available, { provider }).savingPct}% cheaper than the baseline, versus ` +
          `${recommendedRouting('none', { provider }).savingPct}% on your API key alone.`,
      )
    } else {
      warnings.push(
        `Everything will run on your ${name} API key, and you pay for what you use. If you have a Claude or ` +
          'ChatGPT plan, go back and sign in to it: it can do part of the work.',
      )
    }
  }

  // --- Input folder ---------------------------------------------------------
  if (answers.vaultPath) {
    steps.push({
      id: 'vault-path',
      kind: 'vault',
      label: 'Set the Input folder',
      detail: 'Tomes reads it to get names and places right, and never changes it.',
      before: current.inputFolderLabel || current.inputFolder || 'no Input folder chosen',
      after: answers.vaultLabel || answers.vaultPath,
      skipped: current.inputFolder === answers.vaultPath,
    })
  }

  // --- Whisper --------------------------------------------------------------
  const ready = current.addonsReady[WHISPER_ADDON] === true
  if (answers.installWhisper) {
    // Python gate first, and absolute: a known-unsupported python means the
    // install downloads ~1.5 GB and then fails at the torch wheels. There is
    // nothing to acknowledge — it cannot succeed. An absent probe (python
    // undefined) is "could not check" and does not block.
    if (!ready && current.python && !current.python.supported) {
      blockers.push(
        current.python.found
          ? `Python ${current.python.version} was found, but transcription needs 3.10–3.12 — the install ` +
            'would download ~1.5 GB and then fail. Install Python 3.12 from python.org (make it the ' +
            'version `python` runs), then run this set-up again.'
          : 'Python was not found on this computer, and transcription needs it. Install ' +
            "Python 3.12 from python.org (tick 'Add Python to PATH'), then run this set-up again.",
      )
    }
    // Hard gate rather than a warning. Installing a 1.5 GB dependency that
    // then takes hours per session is the worst possible first experience,
    // and someone who clicked through a wizard has not consented to it.
    if (!ready && !current.gpu.detected && !answers.acceptedCpuWhisper) {
      blockers.push(
        'No graphics card was found, so turning recordings into text would use your processor — a three-hour ' +
          'session can take several hours instead of 20–30 minutes. Tick the box to accept that, or skip ' +
          'transcription and use the YouTube caption route instead.',
      )
    }
    steps.push({
      id: `addon-${WHISPER_ADDON}`,
      kind: 'addon',
      label: 'Install transcription, to turn recordings into text',
      detail:
        'Sets it up in a folder of its own (vendor/python-venv) and downloads the speech-to-text ' +
        'model (~1.5–2.5 GB). Nothing is installed outside that folder, no Administrator rights are ' +
        'needed, and uninstalling removes all of it.',
      before: ready ? 'already installed' : 'not installed',
      after: ready ? 'unchanged' : 'installed into vendor/python-venv',
      skipped: ready,
    })
  } else if (!current.gpu.detected && !ready) {
    // Not installing Whisper on a GPU-less machine is the right call — say so
    // rather than leaving them wondering what they missed.
    if (provider === 'openrouter') {
      warnings.push(
        'Have recordings with a track per player? Your OpenRouter key can transcribe them without a ' +
          'graphics card. It needs the transcription step ticked, because that also installs the upload page. ' +
          'Afterwards choose cloud transcription under Settings → Transcription. It is paid, and sends ' +
          'the speech off this computer.',
      )
    }
    warnings.push(
      'Without a graphics card, transcription on this computer is slow, so skipping it is fine. Record the session, upload it to ' +
        'YouTube as unlisted, and import the captions instead — YouTube does the transcription on its ' +
        'hardware. Note that route carries no speaker labels, so expect to answer more questions.',
    )
  }

  if (!current.gpu.detected && (ready || answers.installWhisper)) warnings.push(cloudTranscriptionOffer())

  // Only a suggestion, and none to somebody who has chosen one
  // or whose plan does every step.
  if (current.spendLimitUsd === 0 && answers.provider !== 'plan') {
    warnings.push(
      'You have no spending limit of your own. We suggest one, say $2 for a run, so a big session or ' +
        `a big notes folder can't surprise you. Set it under ${placeName('spendingLimit')}.`,
    )
  }

  // --- Routing --------------------------------------------------------------
  // Whisper present (already installed, or being installed now) means local
  // transcription with speaker tracks. Its absence means the caption route,
  // which needs a stronger model to reconstruct speakers.
  const localTranscription =
    answers.installWhisper || current.addonsReady[WHISPER_ADDON] === true
  const rec = recommendedRouting(sub, { localTranscription, provider })
  const routingSame = sameRouting(current.routing?.perPhase, rec.perPhase)
  steps.push({
    id: 'routing',
    kind: 'routing',
    label: 'Choose the recommended AI for each step',
    detail: rec.label,
    before: describeRouting(current.routing),
    after: routingSame ? 'unchanged' : rec.label,
    skipped: routingSame,
  })
  if (!routingSame && current.routing?.perPhase && Object.keys(current.routing.perPhase).length > 0) {
    warnings.push(
      'You already chose which AI does each step. Applying this plan replaces that — the before/after above ' +
        'shows exactly what changes.',
    )
  }

  // A restart is unavoidable when an add-on is newly enabled: add-on routes are
  // mounted once at startup (server/addons/loader.ts), never mid-session.
  const restartRequired = steps.some((s) => s.kind === 'addon' && !s.skipped)

  return { steps, blockers, warnings, restartRequired, savingPct: rec.savingPct, perPhase: rec.perPhase }
}

/** Does the plan actually change anything? Used to disable the Apply button
 *  when a re-run is a complete no-op. */
export function planIsNoop(plan: SetupPlan): boolean {
  return plan.steps.every((s) => s.skipped)
}
