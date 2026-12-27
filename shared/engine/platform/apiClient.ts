// One way to call a JSON endpoint on the app's own server.
//
// Where the server said what went wrong, `{ "error": "..." }`, a failure reads as
// that. Otherwise it is one of these, and a caller picks the one whose wording
// its users already see.
//
//   status     "GET /api/x failed: HTTP 500"
//   text       "GET /api/x failed: HTTP 500. <first bodySlice chars of the body>"
//   json       "HTTP 500"
//   http-text  "HTTP 500: <first bodySlice chars of the body>"
//
// `status` and `text` start with `<method> <path>` unless `errorPrefix` names
// something else (for example "detect" or "unsloth-config save").

import { appFetch } from './runContext.js'

export type ApiErrorMode = 'status' | 'text' | 'json' | 'http-text'

export interface ApiJsonOptions {
  /** Defaults to GET. */
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  /** Sent as JSON. Leave out for a request with no body. */
  body?: unknown
  errorMode: ApiErrorMode
  /** How much of the response body an error message keeps (`text`, `http-text`). */
  bodySlice?: number
  /** Replaces `<method> <path>` at the start of a `status` / `text` message. */
  errorPrefix?: string
  /** Statuses past 2xx whose JSON body is an answer to act on, not a failure. */
  answers?: readonly number[]
  /** `none` for an endpoint whose answer is not read. Default `json`. */
  parse?: 'json' | 'none'
  /** Gives a GET up once its answer is no longer wanted. */
  signal?: AbortSignal
}

/** A request the server refused. */
export type ApiError = Error & {
  status: number
  /** The system's code when the disk was the reason (server/platform/diskFault.ts). */
  code?: string
}

export const isStatus = (err: unknown, status: number): boolean => (err as Partial<ApiError> | null)?.status === status

/** The error for a refused request: what the server said, else `otherwise` of
 *  the body as text. */
export async function refusal(res: Response, otherwise: (body: string) => string): Promise<ApiError> {
  const body = await res.text().catch(() => '')
  const { error, code } = saidIn(body)
  return Object.assign(new Error(typeof error === 'string' && error ? error : otherwise(body)), {
    status: res.status,
    ...(typeof code === 'string' ? { code } : {}),
  })
}

function saidIn(body: string): { error?: unknown; code?: unknown } {
  try {
    return (JSON.parse(body) as { error?: unknown; code?: unknown } | null) ?? {}
  } catch {
    // Not from Tomes itself, or cut off.
    return {}
  }
}

function failure(res: Response, method: string, path: string, o: ApiJsonOptions): Promise<Error> {
  const label = o.errorPrefix ?? `${method} ${path}`
  return refusal(res, (body) => {
    const start = body.slice(0, o.bodySlice ?? 400)
    switch (o.errorMode) {
      case 'status':
        return `${label} failed: HTTP ${res.status}`
      case 'text':
        return `${label} failed: HTTP ${res.status}. ${start}`
      case 'json':
        return `HTTP ${res.status}`
      case 'http-text':
        return `HTTP ${res.status}: ${start}`
    }
  })
}

export async function apiJson<T>(path: string, options: ApiJsonOptions): Promise<T> {
  const method = options.method ?? 'GET'
  const res =
    method === 'GET' && options.body === undefined
      ? await (options.signal ? appFetch(path, { signal: options.signal }) : appFetch(path))
      : await appFetch(
          path,
          options.body === undefined
            ? { method }
            : {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(options.body),
              },
        )
  if (!res.ok && !options.answers?.includes(res.status)) throw await failure(res, method, path, options)
  if (options.parse === 'none') return undefined as T
  return (await res.json()) as T
}
