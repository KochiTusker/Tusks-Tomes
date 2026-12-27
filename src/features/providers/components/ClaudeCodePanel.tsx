// Claude Code subscription panel. Shows whether the user's local `claude`
// CLI is installed and (best-effort) logged in, and how to fix it if not.
//
// Model selection and per-phase routing happen in the Active Provider +
// Model Profiles cards like any other provider — this panel is only the
// connection-status + "bring your own subscription" guidance surface, mirror
// of LocalLLMPanel's role for local runners.

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { RefreshCw, ShieldAlert, Terminal } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import {
  FAILSAFE_TARGETS,
  getClaudeFailsafeEnabled,
  getFailsafeTarget,
  setClaudeFailsafeEnabled,
  saveContentChoices,
  setFailsafeTarget,
} from '@/features/guardrails'
import { geminiAvailableForRestore } from '@/features/pipeline'
import { emitActiveProviderChanged } from '@/platform/lib/appEvents'
import { useCliStatus } from '../lib/useCliStatus'
import { CliSignInCard } from './CliSignInCard'
import { SIGN_IN_WORDS } from './SubscriptionSignIn'

/** What an AI costs elsewhere on the page follows it. */
const keepFailsafe = () => void saveContentChoices().then(emitActiveProviderChanged).catch((err: Error) => toast.error(err.message))

export function ClaudeCodePanel() {
  const { status, loading, error, recheck } = useCliStatus('/api/claude-code', 'claudeCode')
  const [failsafeOn, setFailsafeOn] = useState(false)
  const [repairModel, setRepairModel] = useState(() => getFailsafeTarget().modelId)
  const [geminiOk, setGeminiOk] = useState(false)
  useEffect(() => {
    setFailsafeOn(getClaudeFailsafeEnabled())
    setRepairModel(getFailsafeTarget().modelId)
    setGeminiOk(geminiAvailableForRestore())
  }, [])

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="h-4 w-4" />
              Claude Code (your subscription)
            </CardTitle>
          </div>
          <Button variant="outline" size="sm" onClick={recheck} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="ml-1">Recheck</span>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && (
          <p className="text-destructive">Couldn't check Claude Code: {error}</p>
        )}

        {status?.tokenFromEnvironment ? (
          <p className="text-xs text-muted-foreground">
            Signed in with a long-lived token set on the server (CLAUDE_CODE_OAUTH_TOKEN). It takes the place of a sign-in
            from here; remove it there to sign in or out from Settings.
          </p>
        ) : (
          status && <CliSignInCard words={SIGN_IN_WORDS.claudeCode} status={status} onChange={recheck} />
        )}

        {/* Explicit-content failsafe — off by default. */}
        <div className="rounded-md border border-border p-3">
          <label className="flex cursor-pointer items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={failsafeOn}
              onChange={(e) => {
                setFailsafeOn(e.target.checked)
                setClaudeFailsafeEnabled(e.target.checked)
                keepFailsafe()
              }}
            />
            <span className="text-sm">
              <span className="flex items-center gap-1 font-medium">
                <ShieldAlert className="h-3.5 w-3.5" />
                Explicit-content failsafe
              </span>
              <span className="text-muted-foreground">
                If Claude Code refuses or blanks a chunk, redo just that chunk on a permissive
                model mid-run; and after a run where a refusal was detected, offer a pass that
                reconciles the chronicle against the raw transcript to restore softened or omitted
                gore, profanity and sexual references. Off by default — ideally never needed.
              </span>
            </span>
          </label>

          {failsafeOn && (
            <div className="mt-3 border-t border-border pt-3">
              <label className="block text-xs font-medium" htmlFor="failsafe-model">
                Repair with
              </label>
              <select
                id="failsafe-model"
                value={repairModel}
                onChange={(e) => {
                  setRepairModel(e.target.value)
                  setFailsafeTarget(e.target.value)
                  keepFailsafe()
                }}
                className="mt-1 h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                {FAILSAFE_TARGETS.map((t) => (
                  <option key={t.modelId} value={t.modelId}>
                    {t.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                {FAILSAFE_TARGETS.find((t) => t.modelId === repairModel)?.why}
              </p>
              <p className="mt-1.5 text-xs text-muted-foreground">
                Every option here was <strong>measured</strong> writing up graphic violence and
                crude dialogue without softening it. A repair runs because something already
                refused the material, so an unproven model would risk refusing it twice.
              </p>
              {!geminiOk &&
                FAILSAFE_TARGETS.find((t) => t.modelId === repairModel)?.provider === 'gemini' && (
                  <p className="mt-1.5 text-amber-700 dark:text-amber-300">
                    ⚠ No Gemini key configured. Pick an OpenRouter option above, or add a Gemini key
                    in Settings → AI and models.
                  </p>
                )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
