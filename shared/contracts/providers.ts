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

/** Where Claude Code's sign-in stands, as Settings shows it
 *  (GET/POST /api/claude-code/sign-in). The app drives Claude Code's own
 *  `claude auth login`; the login it saves stays with Claude Code. `url` is
 *  the publisher's sign-in page, and is only ever served to this computer. */
export type ClaudeCodeSignIn =
  | { state: 'idle' }
  /** Launching Claude Code (in Docker, downloading it first). */
  | { state: 'starting' }
  /** The link is ready: open it, approve, paste the code back. `message`
   *  carries Claude Code's reply to a code it did not accept. */
  | { state: 'waiting'; url: string; message?: string }
  /** A code was sent; Claude Code is finishing the sign-in. */
  | { state: 'checking'; url: string }
  | { state: 'done' }
  | { state: 'failed'; message: string }
