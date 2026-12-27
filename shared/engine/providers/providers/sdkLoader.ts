// The two cloud SDKs, loaded on demand instead of with the page.
//
// `@google/genai` and `openai` are about 2 MB of JavaScript between them,
// roughly 40% of everything the first screen used to load, and nothing on
// that screen needs either one: they are only called when a run, a cache
// or a model list talks to Gemini or OpenRouter. Importing them statically
// made every start wait for both to download and parse, including for
// someone who has neither key.
//
// Each SDK is fetched once, the first time anything asks for it.
// `ensureProvidersInitialized()` starts the fetch as soon as it knows which
// keys exist, so for a configured key the SDK is normally there before the
// first call; a call that comes sooner waits for it. If a load fails, the next
// request tries again rather than remembering the failure.

type GeminiSdk = typeof import('@google/genai')
type OpenAiSdk = typeof import('openai')

function lazySdk<T>(load: () => Promise<T>): { load: () => Promise<T>; loaded: () => T | null } {
  let module: T | null = null
  let pending: Promise<T> | null = null
  return {
    load() {
      if (module) return Promise.resolve(module)
      if (!pending) {
        pending = load().then(
          (m) => {
            module = m
            return m
          },
          (err: unknown) => {
            pending = null
            throw err
          },
        )
      }
      return pending
    },
    loaded: () => module,
  }
}

const gemini = lazySdk<GeminiSdk>(() => import('@google/genai'))
const openai = lazySdk<OpenAiSdk>(() => import('openai'))

/** Fetch the Gemini SDK (once). */
export const loadGeminiSdk = gemini.load
/** The Gemini SDK if it has finished loading, else null. */
export const loadedGeminiSdk = gemini.loaded
/** Fetch the OpenAI SDK, which OpenRouter speaks through (once). */
export const loadOpenAiSdk = openai.load
/** The OpenAI SDK if it has finished loading, else null. */
export const loadedOpenAiSdk = openai.loaded
