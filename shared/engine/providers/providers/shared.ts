// Mechanism shared by the cloud providers' retry loops, and the one reading
// of a subscription CLI's token counts.

import { LIMIT_REACHED, type CliUsage } from '../../../contracts/providers.js'
import { LONGEST_ANSWER_MS } from '../constants.js'
import type { Usage } from './llm.js'

/** Asking again after a wait that long would only pay for a second one. Undefined
 *  when the call that began at `startedAt` failed for another reason. */
export function noAnswerInTime(startedAt: number): Error | undefined {
  // A timer may fire a moment early by this clock.
  if (Date.now() - startedAt < 0.99 * LONGEST_ANSWER_MS) return undefined
  return new Error(
    `The AI did not answer within ${LONGEST_ANSWER_MS / 60_000} minutes, so Tomes stopped waiting. Try again, or choose a faster model for this step.`,
  )
}

/** The token counts a CLI generate route answered with, as a Usage. Fields
 *  the server left out (an older server, a failed parse) read as zero, and
 *  the optional parts are carried only when present. */
export function usageFromCli(u: Partial<CliUsage> | undefined): Usage {
  return {
    inputTokens: u?.inputTokens ?? 0,
    ...(u?.cachedInputTokens ? { cachedInputTokens: u.cachedInputTokens } : {}),
    outputTokens: u?.outputTokens ?? 0,
    ...(u?.thinkingTokens ? { thinkingTokens: u.thinkingTokens } : {}),
  }
}

/** `err`, carrying what was charged for it: an answer that can't be used costs
 *  the same as one that can. */
export function charged<E>(err: E, usage: Usage | null | undefined): E {
  return usage && err instanceof Error ? Object.assign(err, { charged: usage }) : err
}

/** What was charged for a call that failed, however its error is wrapped. */
export function chargeBehind(err: unknown): Usage | undefined {
  for (let e = err; e instanceof Error; e = e.cause) {
    const { charged } = e as { charged?: Usage }
    if (charged) return charged
  }
  return undefined
}

/** A call the AI declined, or its provider blocked: asking again gives the
 *  same answer, so a run marks the part and carries on. `usage` is what the
 *  declined call cost, when the provider said. */
export function refusedCall(message: string, usage?: Usage): Error {
  return charged(Object.assign(new Error(message), { isRefusal: true }), usage)
}

/** A call that reached the model's limit before it wrote anything that can be
 *  used: a run asks for the part again in smaller pieces. */
export function cutShortCall(message: string, usage?: Usage): Error {
  return charged(Object.assign(new Error(message), { isCutShort: true }), usage)
}

/** Whether an error, however wrapped, is a cutShortCall. */
export function isCutShort(err: unknown): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as { isCutShort?: boolean }).isCutShort === true) return true
  }
  return false
}

/** What two calls for one part cost together. */
export function addUsage(a: Usage, b: Usage): Usage {
  const sum = (x?: number, y?: number) => (x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0))
  const cachedInputTokens = sum(a.cachedInputTokens, b.cachedInputTokens)
  const thinkingTokens = sum(a.thinkingTokens, b.thinkingTokens)
  const costUsd = sum(a.costUsd, b.costUsd)
  return {
    ...b,
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    ...(cachedInputTokens !== undefined && { cachedInputTokens }),
    ...(thinkingTokens !== undefined && { thinkingTokens }),
    ...(costUsd !== undefined && { costUsd }),
  }
}

/** What a subscription CLI says when requests came too fast, rather than when
 *  the plan's window is used up: that one names your limit or your usage. */
const TOO_FAST = /rate.?limit|too many requests|\b429\b/i
const WINDOW_SPENT = /(?:hit|reached) your|(?:(?<!not your )usage|session|hour|daily|weekly) limit|extra usage|\bresets\b/i

/** A plan's limit (Claude Code, Codex) worth waiting out for a minute, going by
 *  the CLI's own words after the ones the server puts in front of them. */
export function mayPassSoon(message = ''): boolean {
  const ours = message.indexOf(LIMIT_REACHED)
  const said = ours < 0 ? message : message.slice(ours + LIMIT_REACHED.length)
  return TOO_FAST.test(said) && !WINDOW_SPENT.test(said)
}

/** Whether an error, however wrapped, is a limit marked `passesSoon`. */
export function passesSoon(err: unknown): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as { passesSoon?: boolean }).passesSoon === true) return true
  }
  return false
}

type RefusedCall = Error & { isRefusal: true }

/** The refusal behind an error, however many labels it has been wrapped in;
 *  null for any other failure. */
export function refusalBehind(err: unknown): RefusedCall | null {
  for (let e = err; e instanceof Error; e = e.cause) {
    if ((e as Partial<RefusedCall>).isRefusal === true) return e as RefusedCall
  }
  return null
}

/** Resolves after `ms`; rejects with an AbortError when `signal` fires first. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
  })
}

export interface WrapWithContextOptions {
  /**
   * Copy the original error's own diagnostic flags (for example
   * `isProhibitedContent`) onto the wrapped error, so a caller that inspects
   * them still sees them. Off by default: only a provider whose callers read
   * such flags turns it on.
   */
  carryFlags?: boolean
  /** Called for each flag that could not be copied (a non-configurable property). */
  onFlagSkipped?: (info: { key: string; baseErrorName: string; reason: string }) => void
}

/**
 * Prefix an error's message with `[contextLabel]` and keep the original as
 * `cause`. With no label the error is returned untouched.
 */
export function wrapWithContext(
  err: unknown,
  contextLabel?: string,
  options: WrapWithContextOptions = {},
): Error {
  const base = err instanceof Error ? err : new Error(String(err))
  if (!contextLabel) return base
  const wrapped = new Error(`[${contextLabel}]\n${base.message}`)
  ;(wrapped as Error & { cause?: unknown }).cause = base
  if (!options.carryFlags) return wrapped
  // Without this copy the pipeline's soft-skip path sees
  // `.isProhibitedContent === undefined` on the wrapped error and re-throws,
  // turning a recoverable safety block into a run-killing failure.
  for (const key of Object.getOwnPropertyNames(base)) {
    if (key === 'name' || key === 'message' || key === 'stack' || key === 'cause') continue
    try {
      ;(wrapped as unknown as Record<string, unknown>)[key] =
        (base as unknown as Record<string, unknown>)[key]
    } catch (assignErr) {
      options.onFlagSkipped?.({
        key,
        baseErrorName: base.name,
        reason: String((assignErr as Error)?.message ?? assignErr).slice(0, 120),
      })
    }
  }
  return wrapped
}
