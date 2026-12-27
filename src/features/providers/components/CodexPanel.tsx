// Codex's panel: sign in with a ChatGPT plan, and what the connection is for.
// The ConnectionRow that hosts it carries the live status.

import { SubscriptionSignIn } from './SubscriptionSignIn'

export function CodexPanel() {
  return (
    <div className="space-y-3 text-sm">
      <SubscriptionSignIn tool="codex" />
      <p className="text-xs text-muted-foreground">
        Codex is experimental here: it hasn't yet been proven on a full session, so try a short one first. If your plan's usage runs out mid-run, the run pauses, and carries on from the same place when you resume.
      </p>
    </div>
  )
}
