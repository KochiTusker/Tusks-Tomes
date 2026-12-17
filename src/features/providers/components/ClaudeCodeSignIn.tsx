// Sign in to Claude Code from Settings, without a terminal. The server runs
// Claude Code's own sign-in and relays its link; the user approves it in the
// browser and pastes the code back here. Claude Code keeps the login; the app
// never sees it.

import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, LogIn, LogOut } from 'lucide-react'
import type { ClaudeCodeSignIn as SignIn } from '@shared/contracts/providers'
import { apiJson } from '@/platform/apiClient'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'

const BASE = '/api/claude-code/sign-in'
const ACTIVE: SignIn['state'][] = ['starting', 'waiting', 'checking']

export function ClaudeCodeSignIn({ signedIn, onChange }: { signedIn: boolean; onChange: () => void }) {
  const [signIn, setSignIn] = useState<SignIn>({ state: 'idle' })
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const reported = useRef(false)
  // The parent's callback changes every render; the poll below must not.
  const changed = useRef(onChange)
  changed.current = onChange

  // A poll does not clear the message an action left; an action does.
  const call = useCallback(async (path: string, method: 'GET' | 'POST' | 'DELETE', body?: unknown) => {
    if (method !== 'GET') setError(null)
    try {
      const next = await apiJson<SignIn>(path, { method, body, errorMode: 'json' })
      setSignIn(next)
      if (method === 'GET') setError(null)
      return next
    } catch (err) {
      setError((err as Error).message)
      return null
    }
  }, [])

  // A sign-in left running (another tab, a reload) picks up where it was.
  useEffect(() => {
    void call(BASE, 'GET')
  }, [call])

  // Tell the panel once a sign-in has finished.
  useEffect(() => {
    if (signIn.state !== 'done') {
      reported.current = false
      return
    }
    if (!reported.current) {
      reported.current = true
      changed.current()
    }
  }, [signIn])

  // Follow a running sign-in, on a steady beat that a failed read does not stop.
  const active = ACTIVE.includes(signIn.state)
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => void call(BASE, 'GET'), 1500)
    return () => clearInterval(t)
  }, [active, call])

  const start = async () => {
    setCode('')
    await call(BASE, 'POST')
  }
  const send = async () => {
    const pasted = code.trim()
    if (!pasted) return
    if (await call(`${BASE}/code`, 'POST', { code: pasted })) setCode('')
  }
  const signOut = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiJson('/api/claude-code/sign-out', { method: 'POST', errorMode: 'json' })
      setSignIn({ state: 'idle' })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
      changed.current()
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      {signIn.state === 'idle' || signIn.state === 'done' || signIn.state === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={signedIn ? 'outline' : 'default'} onClick={() => void start()}>
            <LogIn className="h-3.5 w-3.5" />
            <span className="ml-1">{signedIn ? 'Sign in again' : 'Sign in to Claude Code'}</span>
          </Button>
          {signedIn && (
            <Button size="sm" variant="outline" onClick={() => void signOut()} disabled={busy}>
              <LogOut className="h-3.5 w-3.5" />
              <span className="ml-1">Sign out</span>
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            Signs in with your own Pro or Max plan. Claude Code keeps the login on this computer; Tusk's Tomes never sees it.
          </span>
        </div>
      ) : null}

      {signIn.state === 'done' && <p className="text-green-600 dark:text-green-400">Signed in to Claude Code.</p>}
      {signIn.state === 'failed' && <p className="text-destructive">{signIn.message}</p>}

      {signIn.state === 'starting' && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-muted-foreground">
            Starting Claude Code's sign-in… The first time in the Docker version this downloads Claude Code, which takes a
            minute or two.
          </p>
          <Button size="sm" variant="outline" onClick={() => void call(BASE, 'DELETE')}>
            Cancel
          </Button>
        </div>
      )}

      {(signIn.state === 'waiting' || signIn.state === 'checking') && (
        <div className="space-y-2">
          <ol className="ml-4 list-decimal space-y-1">
            <li>
              <a className="inline-flex items-center gap-1 underline" href={signIn.url} target="_blank" rel="noreferrer noopener">
                Open Claude's sign-in page <ExternalLink className="h-3 w-3" />
              </a>{' '}
              and approve the sign-in.
            </li>
            <li>Copy the code it shows you, paste it here, and press Finish.</li>
          </ol>
          <div className="flex gap-2">
            <Input
              aria-label="Sign-in code"
              placeholder="Paste the code here"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void send()
              }}
              disabled={signIn.state === 'checking'}
              autoComplete="off"
              spellCheck={false}
            />
            <Button size="sm" onClick={() => void send()} disabled={signIn.state === 'checking' || !code.trim()}>
              {signIn.state === 'checking' ? 'Checking…' : 'Finish'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void call(BASE, 'DELETE')}>
              Cancel
            </Button>
          </div>
          {signIn.state === 'waiting' && signIn.message && <p className="text-amber-700 dark:text-amber-300">{signIn.message}</p>}
          <p className="text-xs text-muted-foreground">
            If a browser tab opened by itself and you approved the sign-in there, this finishes on its own.
          </p>
        </div>
      )}

      {error && <p className="text-destructive">{error}</p>}
    </div>
  )
}
