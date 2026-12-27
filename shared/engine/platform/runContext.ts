// What one chronicle run brings with it: how the run's code reaches everything
// outside itself, and the values that belong to that run alone.
//
// The run engine (the phases, the providers, the routing and what they load)
// never touches the browser directly. It asks for the current run's context
// and goes through its ports: a store for small documents, the app's own
// /api routes, events a page may listen for, and the diagnostics log. In the
// page there is one context, over localStorage, fetch, window and the
// verbose log, which src/platform/lib/pageRunPorts.ts installs when the page
// starts. There is no default: a call with no context installed fails, so a
// host that forgets its ports cannot borrow another's. A server running runs
// in the background
// gives each run its own (engineering/decisions/
// 0009-runs-survive-closing-the-browser.md), so one run's settings, limit,
// keys or pacing can never reach another.
//
// The engine never holds a context; it asks for the current one each time. A
// host that runs several runs swaps how "current" is found (on the server,
// per async call chain) with setRunContextResolver.

/** What a diagnostics log line is about. */
export type LogCategory =
  | 'pipeline'      // PipelineEvent stream (phase_start, chunk_done, quota_exhausted, …)
  | 'chunk'         // per-chunk start/end/latency timing emitted from chunkedGenerate
  | 'provider'      // ProviderEvent stream (quota_exhausted, auto_fallback)
  | 'gemini'        // useFallback flips, hard-zero detection, exhaustion classification
  | 'sessions'      // buildSession warnings, perPhaseOverrides
  | 'routing'       // putRouting / getRouting transitions
  | 'refresh'       // refreshProviders singleton rebuilds
  | 'fallback'      // RateLimitDialog 'Switch to paid' sequence steps
  | 'cache'         // createPrefixCache / deletePrefixCache lifecycle
  | 'resume'        // resumeFromCheckpoint / planResumeAction dispatch

/** Small documents a run reads and writes: provider settings, the spend
 *  record, guardrails, the failsafe choice. */
export type RunStore = {
  /** A JSON document; `fallback` when the key is absent or unreadable. */
  get<T>(key: string, fallback: T): T
  set(key: string, value: unknown): void
  /** A value kept as plain text rather than JSON; null when absent. */
  getRaw(key: string): string | null
  setRaw(key: string, value: string): void
}

/** Everything outside itself that a run needs. */
export type RunPorts = {
  store: RunStore
  /** The app's own /api routes, called as `fetch` is. */
  fetch: typeof fetch
  /** Asked before every AI call, for a host that must have the run's work on
   *  disk before it pays for more. Rejecting refuses the call. */
  beforeCall?: () => Promise<void>
  /** Tell whoever is watching that something changed. */
  announce: (event: string, detail?: unknown) => void
  diagnostics: {
    log: (category: LogCategory, payload: unknown) => void
    /** Whether the user asked for refused chunks to be kept on disk. */
    keepBlockedChunks: () => boolean
  }
}

/** One run: its ports, and the identity its perRun values are kept under. */
export type RunContext = Readonly<RunPorts>

export function createRunContext(ports: RunPorts): RunContext {
  return { ...ports }
}

let pageContext: RunContext | null = null
let resolve: (() => RunContext) | null = null

/** The page's single context, used when no host has set a resolver. */
export function installPagePorts(ports: RunPorts): void {
  pageContext = createRunContext(ports)
}

/** The context of the run this call belongs to. */
export function currentRunContext(): RunContext {
  const context = resolve ? resolve() : pageContext
  if (!context) throw new Error('No run context: a host must install its ports before any run code is called.')
  return context
}

/** Let a host decide which run a call belongs to; null restores the page's
 *  single context. */
export function setRunContextResolver(next: (() => RunContext) | null): void {
  resolve = next
}

/** A module's own value, one per run: what would be a module variable if only
 *  one run ever existed. `init` makes the value a run starts with, the first
 *  time that run asks. */
export function perRun<T>(init: () => T): { get: () => T; set: (value: T) => void } {
  const values = new WeakMap<RunContext, { value: T }>()
  return {
    get: () => {
      const run = currentRunContext()
      let held = values.get(run)
      if (!held) values.set(run, (held = { value: init() }))
      return held.value
    },
    set: (value) => void values.set(currentRunContext(), { value }),
  }
}

/** `fetch` for the app's own /api routes, through the run's port. */
export const appFetch: typeof fetch = (...args) => currentRunContext().fetch(...args)

/** Raise an app event from code that may run with no page. */
export function announce(event: string, detail?: unknown): void {
  currentRunContext().announce(event, detail)
}

/** One line in the diagnostics log. */
export function runLog(category: LogCategory, payload: unknown): void {
  currentRunContext().diagnostics.log(category, payload)
}
