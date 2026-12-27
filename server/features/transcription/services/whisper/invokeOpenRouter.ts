// Transcribe one piece of a track through OpenRouter's Whisper large-v3.
//
// The sibling of invokeCpp.ts, with one difference in shape: this engine
// only ever sees PIECES (pieces.ts cuts the track at its silences and puts
// the answer back on the track's clock), because OpenRouter's providers stop
// after about a minute of work per request.
//
// Privacy floor: every request asks for zero-data-retention routing and no
// data collection. Whisper large-v3's providers on OpenRouter all offer that;
// if none could serve a request under it, the request fails rather than
// going to one that keeps the audio. There is no escape hatch.

import { promises as fs } from 'node:fs'
import { OPENROUTER_API } from './engineConfig.js'
import { lacksTimings, placesItsLines, parseOpenRouterTranscript, type OpenRouterTranscript, type ReadAnswer } from './openrouterFormat.js'

export type PieceResult = ReadAnswer & { costUsd: number; language?: string }

export const PRIVACY_FLOOR = { zdr: true, data_collection: 'deny' } as const
/** Routing for every piece: the privacy floor, then the cheapest provider
 *  that meets it. Without the sort, OpenRouter spread a test track's pieces
 *  across providers, and those at a 10 s minimum charge cost up to six times
 *  as much per piece. */
export const PIECE_ROUTING = { ...PRIVACY_FLOOR, sort: 'price' } as const

/** How long one request may take before it is abandoned and retried. The
 *  providers give up at about 60 s themselves; this leaves them room. */
const REQUEST_TIMEOUT_MS = 120_000
const MAX_ATTEMPTS = 5
/** A provider may leave the word timings out of an answer. Asking the same one
 *  again tends to bring the same answer, so the next tries go to the fastest
 *  provider instead of the cheapest, and stop here: each answer is charged. */
const MAX_WITHOUT_TIMINGS = 3
/** How long one piece may keep waiting for the in-flight budget. */
const IN_FLIGHT_WAIT_MS = 10 * 60_000

/** Statuses worth another try: rate limits, provider overload and timeouts,
 *  and OpenRouter's in-flight budget (a 402 that names a wait). */
export function isRetryable(status: number, body: string): boolean {
  if (status === 402) return /in_flight_budget/.test(body) && !/weight_exceeds_budget/.test(body)
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || status === 524 || status === 529
}

/** Wait before attempt `attempt` (from 2): the server's Retry-After when it
 *  gave one, otherwise 1 s, 2 s, 4 s, 8 s with a little jitter. */
export function retryDelayMs(attempt: number, retryAfter: string | null, baseMs = 1000): number {
  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(60_000, seconds * 1000)
  return baseMs * 2 ** (attempt - 2) + Math.floor((Math.random() * baseMs) / 4)
}

/** OpenRouter's in-flight budget: the account's remaining credit, held
 *  against requests still running, does not cover another one. It frees as
 *  soon as one of this track's other pieces finishes (about a second), so it
 *  is a reason to queue, not to back off for the minute Retry-After names. */
export function isInFlightBudget(status: number, body: string): boolean {
  return status === 402 && /in_flight_budget/.test(body) && !/weight_exceeds_budget/.test(body)
}

/** A failure a user can act on, without the key or the audio in it. */
export function explainStatus(status: number, body: string, model = 'this model'): string {
  const detail = (() => {
    try {
      return String((JSON.parse(body) as { error?: { message?: string } }).error?.message ?? '').slice(0, 300)
    } catch {
      return body.slice(0, 300)
    }
  })()
  if (status === 401 || status === 403) return 'OpenRouter refused the key. Check it in Settings.'
  if (isInFlightBudget(status, body)) return 'OpenRouter is holding back requests until earlier ones finish (credit in use by requests still running)'
  if (status === 402) return 'OpenRouter says the account is out of credit. Add credit at openrouter.ai, then press Try again.'
  if (status === 404) return `OpenRouter has no zero-data-retention route for ${model} right now. ${detail}`.trim()
  if (status === 413) return 'A piece was larger than OpenRouter accepts. This is a bug in the piece planner; please report it.'
  return `OpenRouter answered ${status}. ${detail}`.trim()
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(t)
      reject(new Error('Aborted'))
    }
    // The listener goes when the wait ends, or a long queue piles them up.
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })

export async function transcribePieceWithOpenRouter(args: {
  file: string
  pieceMs: number
  key: string
  model: string
  language?: string
  signal?: AbortSignal
  /** Told of each charge as it is made, so a track that fails still counts. */
  onCharge?: (usd: number) => void
  /** For tests. */
  fetchImpl?: typeof fetch
  backoffBaseMs?: number
}): Promise<PieceResult> {
  const doFetch = args.fetchImpl ?? fetch
  const audio = await fs.readFile(args.file)
  let lastError = ''
  let withoutTimings = 0
  let costUsd = 0
  const queuedSince = Date.now()
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    if (args.signal?.aborted) throw new Error('Aborted')
    const form = new FormData()
    form.append('model', args.model)
    form.append('file', new Blob([audio], { type: 'audio/wav' }), 'piece.wav')
    form.append('response_format', 'verbose_json')
    form.append('timestamp_granularities[]', 'word')
    form.append('timestamp_granularities[]', 'segment')
    form.append('temperature', '0')
    if (args.language && args.language !== 'auto') form.append('language', args.language)
    form.append('provider', JSON.stringify(withoutTimings > 0 ? { ...PIECE_ROUTING, sort: 'throughput' } : PIECE_ROUTING))

    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    const signal = args.signal ? AbortSignal.any([args.signal, timeout]) : timeout
    let res: Response
    let text: string
    let answer: OpenRouterTranscript | null = null
    try {
      res = await doFetch(`${OPENROUTER_API}/audio/transcriptions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${args.key}` },
        body: form,
        signal,
      })
      // Reading the body can time out too, and a 200 that is not JSON is a
      // provider hiccup: both are worth another try, not a failed track.
      text = await res.text()
      if (res.ok) {
        const parsed = JSON.parse(text) as unknown
        // A 200 carrying an error object, null or anything without a text
        // field is not a transcript: try again rather than lose the piece.
        if (!parsed || typeof parsed !== 'object' || typeof (parsed as { text?: unknown }).text !== 'string') {
          throw new SyntaxError('not a transcript')
        }
        answer = parsed as OpenRouterTranscript
      }
    } catch (err) {
      if (args.signal?.aborted) throw new Error('Aborted')
      lastError = timeout.aborted
        ? `OpenRouter did not answer within ${REQUEST_TIMEOUT_MS / 1000} s`
        : err instanceof SyntaxError
          ? 'OpenRouter sent an answer that was not a transcript'
          : `OpenRouter could not be reached. Check the internet connection (${(err as Error).message})`
      console.warn(`[invoke] OpenRouter piece, try ${attempt}: ${lastError}`)
      if (attempt < MAX_ATTEMPTS) await sleep(retryDelayMs(attempt + 1, null, args.backoffBaseMs), args.signal)
      continue
    }
    if (answer) {
      const charge = typeof answer.usage?.cost === 'number' ? answer.usage.cost : 0
      costUsd += charge
      args.onCharge?.(charge)
      // Tomes places every line by its word timings. When no provider sends
      // them for this piece, the line's own start and end will do: a piece is
      // short, so the line is still between the right neighbours. Text with
      // no times at all cannot be merged into the session and must not be
      // allowed to look as though it worked.
      if (lacksTimings(answer)) {
        withoutTimings += 1
        lastError = `${args.model} returned text without word timings, which Tomes needs to place each line. Try again, or choose a model that provides them (Whisper large-v3 does).`
        console.warn(`[invoke] OpenRouter piece, try ${attempt}: ${lastError}`)
        const last = withoutTimings >= MAX_WITHOUT_TIMINGS || attempt === MAX_ATTEMPTS
        if (!last) {
          await sleep(retryDelayMs(attempt + 1, null, args.backoffBaseMs), args.signal)
          continue
        }
        if (!placesItsLines(answer)) throw new Error(lastError)
      }
      return {
        ...parseOpenRouterTranscript(answer, args.pieceMs),
        costUsd,
        language: answer.language,
      }
    }
    lastError = explainStatus(res.status, text, args.model)
    if (isInFlightBudget(res.status, text) && Date.now() - queuedSince < IN_FLIGHT_WAIT_MS) {
      // Queue rather than spend a try: wait 0.5-1.5 s and ask again.
      attempt--
      await sleep((args.backoffBaseMs ?? 1000) * (0.5 + Math.random()), args.signal)
      continue
    }
    if (!isRetryable(res.status, text)) throw new Error(lastError)
    console.warn(`[invoke] OpenRouter piece, try ${attempt}: ${lastError}`)
    if (attempt < MAX_ATTEMPTS) await sleep(retryDelayMs(attempt + 1, res.headers.get('retry-after'), args.backoffBaseMs), args.signal)
  }
  throw new Error(`${lastError} (gave up after ${MAX_ATTEMPTS} tries)`)
}
