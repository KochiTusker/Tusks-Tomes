// The cloud connections a run can actually be routed to.
//
// Direct Anthropic and OpenAI keys were retired: OpenRouter reaches the same
// models at the same pass-through rates with one key, so a second and third
// key bought nothing. Gemini keeps its own direct key deliberately: measured
// cheaper direct than through OpenRouter, and the one decoder collapse seen in
// testing happened on the OpenRouter route.
//
// `claudeCode` and `codex` are NOT the retired pair. They bill against a
// subscription rather than an API key and stay exactly as they were.
//
// Config written before the retirement is migrated on read; the server's
// legacyProviders.ts owns the only remaining reference to the old names.
export type CloudProvider = 'gemini' | 'claudeCode' | 'codex' | 'openrouter'

export type GeminiTier = 'paid' | 'free' | 'auto'

/** Where a subscription tool's sign-in stands, as Settings shows it
 *  (GET/POST /api/claude-code/sign-in and /api/codex/sign-in). The app drives
 *  the tool's own sign-in; the login it saves stays with the tool. `url` is
 *  the publisher's sign-in page. It and `code` are only ever served to this
 *  computer. */
export type CliSignIn =
  | { state: 'idle' }
  /** Launching the tool. `downloading` while Docker fetches it first;
   *  `seconds` since it was started. */
  | { state: 'starting'; downloading?: true; seconds?: number }
  /** The link is ready to open and approve. With `code`, the user types that
   *  code into the page (Codex) and the tool notices; without it, the page
   *  shows a code to paste back (Claude Code). `message` is why a pasted code
   *  was not accepted. */
  | { state: 'waiting'; url: string; code?: string; message?: string }
  /** A code was pasted; the tool is finishing the sign-in. */
  | { state: 'checking'; url: string }
  | { state: 'done' }
  | { state: 'failed'; message: string }

/** What the generate routes put between a tool's name and its own words when a
 *  plan's limit stops a call. The engine reads only what follows it. */
export const LIMIT_REACHED = ' usage limit reached: '

/** Token use a subscription CLI reports for one call, as the generate routes
 *  answer it (POST /api/claude-code/generate, POST /api/codex/generate).
 *  `inputTokens` counts every prompt token the model read, cached ones
 *  included, so it compares across connections; `cachedInputTokens` is the
 *  part served from the prompt cache. `outputTokens` includes any thinking;
 *  `thinkingTokens` is that part: billed as output wherever it is charged,
 *  but reported in a separate field and easy to drop (Gemini's
 *  `thoughtsTokenCount` once was). The optional fields are left out when
 *  zero. Usage (src) and UsageCall (runUsage.ts) build on this shape. */
export type CliUsage = {
  inputTokens: number
  cachedInputTokens?: number
  outputTokens: number
  thinkingTokens?: number
}
