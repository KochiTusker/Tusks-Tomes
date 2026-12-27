// Sign in to Claude Code or Codex from Settings, without a terminal, one
// numbered step at a time, all of them on show before the first is pressed.
// The server runs the tool's own sign-in and relays it (server cliSignIn.ts);
// the user approves in the browser. Claude's page shows a code to paste back
// here; for Codex the code is shown here, to type into ChatGPT's page. The
// tool keeps the login; the app never sees it. Tusk's Vault shows the same
// steps in the same words.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CheckCircle2, ExternalLink } from 'lucide-react'
import type { CliSignIn } from '@shared/contracts/providers'
import { apiJson } from '@shared/engine/platform/apiClient'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import type { CliStatus } from '../lib/useCliStatus'

/** The words that differ between the two. */
export interface SignInWords {
  /** Route prefix: `/api/claude-code` or `/api/codex`. */
  api: string
  tool: string
  /** Whose page opens, and whose account approves. */
  account: string
  plan: string
  publisher: string
  /** What the first press downloads in Docker. */
  downloadSize: string
  /** How to install it without Docker. */
  install: ReactNode
  /** Codex: the code is shown here and typed there. */
  showsCode?: true
  /** What to do when the account's page won't have it. */
  trouble?: string
  /** Said when a login may exist where Tomes cannot see it. */
  unseen?: string
}

const ACTIVE: CliSignIn['state'][] = ['starting', 'waiting', 'checking']

export function CliSignInCard({ words, status, onChange }: { words: SignInWords; status: CliStatus; onChange: () => void }) {
  const { api, tool, account } = words
  const base = `${api}/sign-in`
  const [signIn, setSignIn] = useState<CliSignIn>({ state: 'idle' })
  const [error, setError] = useState<string | null>(null)
  const [lost, setLost] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The parent's callback changes every render; the effects below must not.
  const changed = useRef(onChange)
  changed.current = onChange

  // What went wrong with a read lasts until the next good one; what went wrong
  // with a press, until the next press.
  const read = useCallback(async () => {
    try {
      setSignIn(await apiJson<CliSignIn>(base, { errorMode: 'json' }))
      setLost(null)
    } catch (err) {
      setLost((err as Error).message)
    }
  }, [base])

  /** Resolves with what went wrong, or null. */
  const act = async (method: 'POST' | 'DELETE', path = base, body?: unknown): Promise<string | null> => {
    setError(null)
    setBusy(true)
    try {
      setSignIn(await apiJson<CliSignIn>(path, { method, body, errorMode: 'json' }))
      return null
    } catch (err) {
      return (err as Error).message
    } finally {
      setBusy(false)
    }
  }

  // A sign-in left running (another tab, a reload) picks up where it was.
  useEffect(() => {
    void read()
  }, [read])

  // Once a sign-in has ended, well or not, the panel checks again: it may have
  // installed the tool, or signed it in.
  const active = ACTIVE.includes(signIn.state)
  const wasActive = useRef(false)
  useEffect(() => {
    if (signIn.state === 'done' || (wasActive.current && !active)) changed.current()
    wasActive.current = active
  }, [signIn.state, active])

  // Follow a running sign-in, on a steady beat that a failed read does not stop.
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => void read(), 1500)
    return () => clearInterval(t)
  }, [active, read])

  const signOut = async () => {
    setBusy(true)
    setError(null)
    try {
      await apiJson(`${api}/sign-out`, { method: 'POST', errorMode: 'json' })
      setSignIn({ state: 'idle' })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
      changed.current()
    }
  }

  // The status has it: from here on it alone says whether anyone is signed in.
  const seen = status.authenticated && (status.installed || !!status.probeFailed)
  useEffect(() => {
    if (seen) setSignIn((s) => (s.state === 'done' ? { state: 'idle' } : s))
  }, [seen, signIn.state])
  // A version that can't be asked is judged by its login file, and a Mac has
  // none, so a sign-in that has just finished counts too.
  const signedIn = seen || signIn.state === 'done'

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <p>
        Uses the {words.plan} plan you already pay for. There is no API key and no extra bill; chronicles count towards
        your plan's usage limits.
      </p>
      {status.installsOnSignIn && (
        <p className="text-xs text-muted-foreground">
          {tool} runs inside Docker with a sign-in of its own, separate from any {tool} on this computer. You do this
          once: it stays signed in when Tomes restarts or updates. Tomes never sees your password or your login.
        </p>
      )}
      {(error ?? lost) && <p role="alert" className="text-destructive">{error ?? lost}</p>}
      {signedIn && !active ? (
        <>
          <Good>Signed in</Good>
          <p>
            Chronicles are written with it unless Tomes already uses another AI. To change that, use Plan &amp; routing,
            further down this page.
          </p>
          <Button size="sm" variant="outline" onClick={() => void signOut()} disabled={busy}>
            Sign out
          </Button>
          <p className="text-xs text-muted-foreground">
            To use another {account} account, or if a run says the sign-in has ended, sign out and sign in again.
          </p>
        </>
      ) : (
        <Steps
          words={words}
          status={status}
          signIn={signIn}
          busy={busy}
          onStart={() => void act('POST').then(setError)}
          onCode={(code) => act('POST', `${base}/code`, { code })}
          onCancel={() => void act('DELETE').then(setError)}
          onCheck={onChange}
        />
      )}
    </div>
  )
}

function Steps({ words, status, signIn, busy, onStart, onCode, onCancel, onCheck }: {
  words: SignInWords
  status: CliStatus
  signIn: CliSignIn
  busy: boolean
  onStart: () => void
  onCode: (code: string) => Promise<string | null>
  onCancel: () => void
  onCheck: () => void
}) {
  const { tool, account, showsCode } = words
  const open = signIn.state === 'waiting' || signIn.state === 'checking' ? signIn : null
  const code = open?.state === 'waiting' ? open.code : undefined
  const again = showsCode ? 'Get a new code' : 'Get a new link'
  const missing = !status.installed && !status.installsOnSignIn && !status.probeFailed
  const cancel = (
    <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
      Cancel
    </Button>
  )
  return (
    <ol className="space-y-4">
      <Step n={1} title="Start the sign-in" about={!open && <FirstPress words={words} status={status} />}>
        {open ? (
          <Good>{tool} is ready</Good>
        ) : signIn.state === 'starting' ? (
          <>
            <Waiting what={signIn.downloading ? `Downloading ${tool}` : `Getting your sign-in ${showsCode ? 'code' : 'link'}`} seconds={signIn.seconds ?? 0} />
            {cancel}
          </>
        ) : (
          <>
            {signIn.state === 'failed' && <p role="alert" className="text-amber-700 dark:text-amber-300">{signIn.message}</p>}
            {missing ? (
              <Button size="sm" variant="outline" onClick={onCheck}>
                Check again
              </Button>
            ) : (
              <Button size="sm" disabled={busy} onClick={onStart}>
                {signIn.state === 'failed' ? again : `Sign in to ${tool}`}
              </Button>
            )}
            {words.unseen && status.installed && !status.installsOnSignIn && (
              <p className="text-xs text-muted-foreground">{words.unseen}</p>
            )}
          </>
        )}
      </Step>
      <Step
        n={2}
        title={showsCode ? `Open ${account}'s page` : `Approve it on ${account}'s page`}
        about={`${open ? 'This opens' : 'A button appears here. It opens'} ${account}'s own website in a new tab. Sign in there${showsCode ? '.' : ' and press Authorize.'}`}
      >
        {open && (
          <Button size="sm" asChild>
            <a href={open.url} target="_blank" rel="noreferrer noopener">
              <ExternalLink /> Open {account}'s sign-in page
            </a>
          </Button>
        )}
      </Step>
      <Step
        n={3}
        title={showsCode ? 'Enter the code there' : 'Paste the code here'}
        about={
          showsCode
            ? `${code ? 'Type this code' : 'A short code appears here. Type it'} into ${account}'s page and approve. Then come back: this finishes on its own.`
            : `${account}'s page then shows a long code. Copy all of it, come back to this tab and paste it.`
        }
      >
        {code && <ShownCode code={code} trouble={words.trouble} />}
        {open && !showsCode && <CodeBox checking={open.state === 'checking'} busy={busy} onCode={onCode} />}
        {open?.state === 'waiting' && open.message && <p role="alert" className="text-amber-700 dark:text-amber-300">{open.message}</p>}
        {open && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={onStart}>
              {again}
            </Button>
            {cancel}
          </div>
        )}
        {open && !showsCode && !status.installsOnSignIn && (
          <p className="text-xs text-muted-foreground">
            If a browser tab opened by itself and you approved the sign-in there, this finishes on its own.
          </p>
        )}
      </Step>
    </ol>
  )
}

function Step({ n, title, about, children }: { n: number; title: string; about: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold">
        {n}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="font-medium">{title}</p>
        {about && <p className="text-muted-foreground">{about}</p>}
        {children}
      </div>
    </li>
  )
}

function Good({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 font-medium text-green-700 dark:text-green-400">
      <CheckCircle2 className="h-4 w-4" /> {children}
    </p>
  )
}

/** What pressing the button does, said before it is pressed. */
function FirstPress({ words, status }: { words: SignInWords; status: CliStatus }) {
  if (status.probeFailed) return <>Tomes couldn't check {words.tool} just now ({status.probeFailed}). You can still try to sign in.</>
  if (status.installed) return <>This gets a sign-in {words.showsCode ? 'code' : 'link'} from {words.account}.</>
  if (status.installsOnSignIn) {
    return (
      <>
        The first time, this downloads {words.tool} from {words.publisher} into Docker (about {words.downloadSize}). It
        usually takes a minute or two, and happens once.
      </>
    )
  }
  return <>{words.tool} has to be on this computer first. {words.install}, restart Tomes, then check again here.</>
}

/** Neither the download nor the tool says how far along it is, so this shows
 *  that it is moving and for how long it has been. */
function Waiting({ what, seconds }: { what: string; seconds: number }) {
  return (
    <>
      <p role="status">{what}…</p>
      <div role="progressbar" aria-label={what} className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-muted">
        <div className="h-full w-full animate-pulse rounded-full bg-primary" />
      </div>
      <p className="text-xs text-muted-foreground">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} so far. You can leave this page; it carries on.
        {seconds >= 180 && " This is slower than usual. If it doesn't move on, check the internet connection, cancel and try again."}
      </p>
    </>
  )
}

function ShownCode({ code, trouble }: { code: string; trouble?: string }) {
  const [copied, setCopied] = useState('')
  const copy = () =>
    void navigator.clipboard.writeText(code).then(
      () => setCopied('Copied'),
      () => setCopied('Select the code and copy it'),
    )
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <code className="select-all rounded-md border border-border bg-muted px-3 py-1.5 text-lg tracking-widest text-foreground">{code}</code>
        <Button size="sm" variant="outline" onClick={copy}>
          {copied || 'Copy'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        The code works for 15 minutes and is only for you: don't share it. {trouble}
      </p>
    </>
  )
}

function CodeBox({ checking, busy, onCode }: { checking: boolean; busy: boolean; onCode: (code: string) => Promise<string | null> }) {
  const [code, setCode] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const send = async (e: FormEvent) => {
    e.preventDefault()
    // A long code copied off a page can bring line breaks with it.
    const pasted = code.replace(/\s+/g, '')
    if (!pasted) return
    const wrong = await onCode(pasted)
    setProblem(wrong)
    if (!wrong) setCode('')
  }
  return (
    <form className="flex flex-wrap gap-2" onSubmit={(e) => void send(e)}>
      <Input
        aria-label="Sign-in code"
        className="min-w-0 flex-1 basis-48"
        placeholder="Paste the code here"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        disabled={checking}
        autoComplete="off"
        spellCheck={false}
      />
      <Button size="sm" type="submit" disabled={checking || busy || !code.trim()}>
        {checking ? 'Checking…' : 'Finish'}
      </Button>
      {problem && <p role="alert" className="basis-full text-amber-700 dark:text-amber-300">{problem}</p>}
    </form>
  )
}
