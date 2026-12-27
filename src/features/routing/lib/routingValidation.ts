// Stage 2 — Routing config validation.
//
// Surfaces problems BEFORE the user clicks Save in HybridRoutingEditor.
// Historically, broken routing configurations have caused mid-run
// pipeline failures (stale per-phase overrides, models the pricing
// table doesn't know about, etc). This module is the editor-side gate
// that catches them at edit time instead of run time.
//
// Pure functions only — no React, no fetches. The editor calls
// `validateRouting(doc)` after every change and renders the result.

import type { RoutingDocument, PhaseRouteEntry } from '@shared/engine/routing/routing'
import type { SlotAvailability } from '@shared/contracts/modelProbe'
import { codexModelGone, isCodexModelGone } from '@shared/models/codex'
import { GEMINI_PRICING } from '@/features/providers'

export type ValidationSeverity = 'error' | 'warning'

export interface ValidationFinding {
  severity: ValidationSeverity
  phase?: keyof NonNullable<RoutingDocument['perPhase']> | 'wrapped'
  /** Short label for inline display. */
  title: string
  /** Longer prose for tooltips / expanded views. */
  detail: string
  /** Suggested user action. */
  remedy?: string
}

export interface ValidationResult {
  findings: ValidationFinding[]
  hasErrors: boolean
  hasWarnings: boolean
  /** True when no findings at all. */
  clean: boolean
}

const PHASES = ['phase1', 'phase2', 'phase3', 'phase4', 'phase6'] as const

function isKnownPricedModel(provider: string | undefined, modelId: string | undefined): boolean {
  if (!modelId) return true // inherit from defaults — known by construction
  if (provider === 'gemini') {
    if (modelId in GEMINI_PRICING.paid) return true
    // Heuristic fallback also handles preview names — only warn if no fallback would match
    const m = modelId.toLowerCase()
    if (m.includes('lite') || m.includes('flash') || m.includes('pro')) return true
    return false
  }
  // Everything else — the subscription CLIs and OpenRouter's ~400-model
  // catalogue — has no fixed rate table to check against, so model names are
  // left to the downstream pipeline rather than guessed at here.
  return true
}

/** `codex`: what Codex offers now, when that is known. */
export function validateRouting(doc: RoutingDocument | null, codex?: SlotAvailability): ValidationResult {
  const findings: ValidationFinding[] = []
  if (!doc) {
    return { findings, hasErrors: false, hasWarnings: false, clean: true }
  }

  const globalProvider = doc.lastSelectedProvider
  const globalTier = doc.geminiTier
  const overrides = doc.perPhase ?? {}

  const entries: [NonNullable<ValidationFinding['phase']>, string, PhaseRouteEntry | undefined][] = [
    ...PHASES.map((phase): (typeof entries)[number] => [phase, phase, overrides[phase]]),
    ['wrapped', 'Campaign Wrapped', doc.wrapped],
  ]
  for (const [phase, name, entry] of entries) {
    if (!entry) continue

    if (entry.target === 'local') {
      if (!entry.modelId) {
        findings.push({
          severity: 'error',
          phase,
          title: `${name} has no local model id`,
          detail: 'A local routing entry was created but no modelId was set. The pipeline cannot dispatch this phase.',
          remedy: 'Pick a local model in the dropdown or clear this per-phase override.',
        })
      }
      continue
    }

    // Cloud entry
    const effectiveProvider = entry.cloudProvider ?? globalProvider
    if (!effectiveProvider) {
      findings.push({
        severity: 'warning',
        phase,
        title: `${name} has no provider`,
        detail: 'Per-phase override sets the target to cloud but no provider is selected — neither in this entry nor as the global active provider.',
        remedy: 'Pick a global Active Provider in Settings or set cloudProvider explicitly for this phase.',
      })
      continue
    }

    // Unknown model — warn but don't block (the pipeline silently falls back
    // to flagship-tier chunk sizing, which is safe but means cost estimates
    // will be wrong).
    if (!isKnownPricedModel(effectiveProvider, entry.modelId)) {
      findings.push({
        severity: 'warning',
        phase,
        title: `${name} uses an unrecognised model`,
        detail: `"${entry.modelId}" is not in the pricing table for ${effectiveProvider}. The pipeline will still run (with flagship-default chunk sizing) but cost estimates for this phase will be missing or inaccurate.`,
        remedy: 'Pick a known model from the dropdown, or accept that the cost preview won\'t reflect this phase.',
      })
    }

    if (effectiveProvider === 'codex' && entry.modelId && isCodexModelGone(entry.modelId, codex)) {
      findings.push({
        severity: 'warning',
        phase,
        title: `${name} uses a Codex model that is gone`,
        detail: codexModelGone(entry.modelId),
      })
    }

    // Stale per-phase tier override (Gemini-specific).
    if (
      // Campaign Wrapped is chosen on its own, whichever key the steps use.
      phase !== 'wrapped' &&
      effectiveProvider === 'gemini' &&
      entry.geminiTier &&
      globalTier &&
      entry.geminiTier !== globalTier &&
      // 'auto' for either side is a "match anything" — don't warn
      entry.geminiTier !== 'auto' &&
      globalTier !== 'auto'
    ) {
      findings.push({
        severity: 'warning',
        phase,
        title: `${name} pinned to ${entry.geminiTier} but global tier is ${globalTier}`,
        detail: `This per-phase override pins ${phase} to Gemini ${entry.geminiTier} regardless of the global tier selector. That's usually intentional (e.g. Free for grounding, Paid for chronicle), but if you didn't mean to keep it pinned after flipping the global tier, the override survived your flip.`,
        remedy: `Clear the ${phase} per-phase override if the global tier (${globalTier}) is what you actually want for this phase.`,
      })
    }
  }

  const hasErrors = findings.some((f) => f.severity === 'error')
  const hasWarnings = findings.some((f) => f.severity === 'warning')
  return { findings, hasErrors, hasWarnings, clean: findings.length === 0 }
}

