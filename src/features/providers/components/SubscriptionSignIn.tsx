// Signing in to Claude Code or Codex, wherever it is offered: its row in
// Settings, and guided set-up.

import { useCliStatus } from '../lib/useCliStatus'
import { CliSignInCard, type SignInWords } from './CliSignInCard'

export const SIGN_IN_WORDS: Record<'claudeCode' | 'codex', SignInWords> = {
  claudeCode: {
    api: '/api/claude-code',
    tool: 'Claude Code',
    account: 'Claude',
    plan: 'Claude Pro or Max',
    publisher: 'Anthropic',
    downloadSize: '160 MB',
    install: (
      <a className="underline" href="https://docs.claude.com/en/docs/claude-code" target="_blank" rel="noreferrer">
        Install it from Anthropic
      </a>
    ),
    unseen:
      "Already signed in? On a Mac the login can live in the Keychain, where Tomes can't see it. If chronicles write, there is nothing to do here.",
  },
  codex: {
    api: '/api/codex',
    tool: 'Codex',
    account: 'ChatGPT',
    plan: 'ChatGPT Plus or Pro',
    publisher: 'OpenAI',
    downloadSize: '160 MB',
    install: <>Install it with <code>npm install -g @openai/codex</code></>,
    showsCode: true,
    trouble:
      "If ChatGPT says device codes are turned off, turn them on in ChatGPT's own settings, under Security, then get a new code. On a work account, your admin decides.",
  },
}

export function SubscriptionSignIn({ tool }: { tool: 'claudeCode' | 'codex' }) {
  const words = SIGN_IN_WORDS[tool]
  const { status, error, recheck } = useCliStatus(words.api, tool)
  return (
    <>
      {error && <p className="text-destructive">Couldn't check {words.tool}: {error}</p>}
      {status && <CliSignInCard words={words} status={status} onChange={recheck} />}
    </>
  )
}
