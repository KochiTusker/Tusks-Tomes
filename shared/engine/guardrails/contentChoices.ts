// What the AI may write, and who redoes a part Claude Code refuses, as one
// choice: Tomes keeps it in settings.json, and each page takes it up from
// there when it opens (src/features/guardrails/lib/keepContentChoices.ts).

import { currentRunContext } from '../platform/runContext.js'
import { FAILSAFE_TARGETS } from './failsafeTargets.js'
import { getClaudeFailsafeEnabled, getFailsafeTarget, setClaudeFailsafeEnabled, setFailsafeTarget } from './claudeFailsafe.js'
import { DEFAULT_GUARDRAILS, GUARDRAIL_KEYS, getGuardrails, setGuardrails, type GuardrailsSettings } from './guardrails.js'

export type ContentChoices = {
  guardrails: GuardrailsSettings
  redoRefused: boolean
  /** The model that redoes it: one of FAILSAFE_TARGETS. */
  redoWith: string
}

/** Null for anything that is not a choice: nobody has made one yet. */
export function coerceContentChoices(raw: unknown): ContentChoices | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { guardrails, redoRefused, redoWith } = raw as Record<string, unknown>
  const on = (guardrails && typeof guardrails === 'object' ? guardrails : {}) as Record<string, unknown>
  const next = { ...DEFAULT_GUARDRAILS }
  for (const key of GUARDRAIL_KEYS) next[key] = on[key] === true
  return {
    guardrails: next,
    redoRefused: redoRefused === true,
    redoWith: (FAILSAFE_TARGETS.find((t) => t.modelId === redoWith) ?? FAILSAFE_TARGETS[0]).modelId,
  }
}

/** The choices the current run or page goes by. */
export const contentChoices = (): ContentChoices => ({
  guardrails: getGuardrails(),
  redoRefused: getClaudeFailsafeEnabled(),
  redoWith: getFailsafeTarget().modelId,
})

/** Whether any of them was ever made here. */
export function hasContentChoices(): boolean {
  const { store } = currentRunContext()
  return store.getRaw('guardrails_settings') !== null || store.getRaw('claude_failsafe_enabled') !== null || store.getRaw('claude_failsafe_model') !== null
}

export function putContentChoices({ guardrails, redoRefused, redoWith }: ContentChoices): void {
  setGuardrails(guardrails)
  setClaudeFailsafeEnabled(redoRefused)
  setFailsafeTarget(redoWith)
}
