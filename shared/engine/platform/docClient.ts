// A client for one server-held JSON document: fetched once, cached in memory,
// shared by every consumer, and announced to subscribers whenever it changes.
//
// The Chronicle tab, the Settings cards and the pipeline all read the same
// document, so they share one fetch and hear about each other's saves instead
// of bouncing through localStorage.

import { refusal } from './apiClient.js'
import { appFetch, perRun } from './runContext.js'

export interface DocClientOptions<T> {
  /** The document's route, for example `/api/glossary`. */
  path: string
  /** Shape whatever the server sent into the document the app works with. */
  normalise?: (raw: T) => T
}

export interface DocClient<T> {
  /** The cached document, fetching it on first use. Concurrent first calls share one request. */
  get(): Promise<T>
  /** The document as the server has it now, for a save that must not undo
   *  another window's. The cache stays as it was until something is saved. */
  latest(): Promise<T>
  /** The cached document, or null before the first fetch finishes. */
  peek(): T | null
  /** Replace the cache and notify subscribers, for a write made elsewhere. */
  emit(doc: T): void
  /** Save the whole document with PUT to `path`; the server's answer becomes the cache. `query` is appended as is. */
  put(doc: T, query?: `?${string}`): Promise<T>
  subscribe(fn: (doc: T) => void): () => void
}

/** The failure of a write: what the server said, else method, path, status and
 *  the first 400 characters of the body. */
export const writeFailure = (method: string, path: string, res: Response): Promise<Error> =>
  refusal(res, (body) => `${method} ${path} failed: HTTP ${res.status}. ${body.slice(0, 400)}`)

export function createDocClient<T>({ path, normalise }: DocClientOptions<T>): DocClient<T> {
  // Per run, so a run on the server reads the document as it is when it
  // starts; the page is one run and keeps one copy.
  const held = perRun<{ cache: T | null; inflight: Promise<T> | null }>(() => ({ cache: null, inflight: null }))
  const listeners = new Set<(doc: T) => void>()

  function emit(doc: T): void {
    held.get().cache = doc
    for (const l of listeners) l(doc)
  }

  async function latest(): Promise<T> {
    const res = await appFetch(path)
    if (!res.ok) throw await refusal(res, () => `GET ${path} failed: HTTP ${res.status}`)
    const raw = (await res.json()) as T
    return normalise ? normalise(raw) : raw
  }

  return {
    async get() {
      const own = held.get()
      if (own.cache) return own.cache
      if (own.inflight) return own.inflight
      const loading = (async () => {
        try {
          const doc = await latest()
          emit(doc)
          return doc
        } finally {
          own.inflight = null
        }
      })()
      own.inflight = loading
      return loading
    },
    latest,
    peek: () => held.get().cache,
    emit,
    async put(doc, query) {
      const res = await appFetch(path + (query ?? ''), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(doc),
      })
      if (!res.ok) throw await writeFailure('PUT', path, res)
      const saved = (await res.json()) as T
      emit(saved)
      return saved
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}
