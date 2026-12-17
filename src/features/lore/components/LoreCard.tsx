// The shared lore folder on the Tome of Lore tab: where it is, what Tomes
// saves into it, and the one way to set it: choose a folder (a synced drive,
// say). The folder picked is the folder; it has no fixed name. Mirrors
// VaultPairCard, with actions Tomes can take itself.

import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { FlameLoader } from '../../../platform/components/FlameLoader'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/platform/ui/card'
import {
  chooseLoreLocation,
  getLoreStatus,
  pickLoreLocation,
  previewLoreLocation,
  resetLoreLocation,
  type LoreChoicePreview,
  type LoreStatus,
} from '@/features/lore/lib/lore'

const SOURCE_LABEL: Record<LoreStatus['source'], string> = {
  env: 'set by TUSKS_LORE_DIR',
  chosen: 'the folder you chose',
  none: 'not chosen',
}

type Pending = { path: string; preview: Extract<LoreChoicePreview, { ok: true }> }

function joinPath(root: string, ...parts: string[]): string {
  const sep = root.includes('\\') ? '\\' : '/'
  return [root.replace(/[\\/]+$/, ''), ...parts].join(sep)
}

export function LoreCard() {
  const [status, setStatus] = useState<LoreStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [typing, setTyping] = useState(false)
  const [typedPath, setTypedPath] = useState('')

  async function refresh() {
    setLoading(true)
    setError(null)
    try {
      setStatus(await getLoreStatus())
    } catch (err) {
      setError((err as Error).message)
      setStatus(null)
    } finally {
      setLoading(false)
    }
  }

  async function browse() {
    setBusy(true)
    try {
      const result = await pickLoreLocation()
      if (result.ok) {
        if (result.preview.ok) setPending({ path: result.path, preview: result.preview })
        else toast.error(result.preview.error)
      } else if (result.reason === 'unavailable') {
        // No desktop dialog here (a headless or remote setup): type it.
        setTyping(true)
      } else if (result.reason === 'error') {
        toast.error(`Couldn't open the folder picker: ${result.detail ?? 'unknown error'}`)
      }
    } catch (err) {
      toast.error(`Couldn't open the folder picker: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function checkTyped() {
    setBusy(true)
    try {
      const preview = await previewLoreLocation(typedPath)
      if (preview.ok) setPending({ path: typedPath, preview })
      else toast.error(preview.error)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (!pending) return
    setBusy(true)
    try {
      const next = await chooseLoreLocation(pending.path)
      setStatus(next)
      setPending(null)
      setTyping(false)
      setTypedPath('')
      toast.success(
        next.action === 'create'
          ? `Set up ${next.loreRoot} as your lore folder`
          : `Tomes now saves to ${next.loreRoot}`,
      )
    } catch (err) {
      toast.error(`Couldn't use that folder: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    setBusy(true)
    try {
      setStatus(await resetLoreLocation())
      toast.success('Forgot the lore folder. Choose one to save chronicles again.')
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-amber-500" />
            Tusk's Lore — shared lore folder
          </CardTitle>
          <CardDescription>
            The folder you pick for both Tusk's Tomes and Tusk's Vault: Tomes
            saves everything it makes there (chronicles, cleaned transcripts
            and your saved runs) and Vault reads it. It can be any folder,
            including one in Google Drive or another synced drive. App
            settings stay on this computer.
          </CardDescription>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={refresh}
          disabled={loading}
          aria-label="Check the lore folder again"
        >
          {loading ? (
            <FlameLoader size={16} className="mr-1" />
          ) : (
            <RefreshCw className="mr-1 h-4 w-4" />
          )}
          {loading ? 'Checking…' : 'Check again'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            Couldn't check Lore status: {error}
          </div>
        )}
        {!error && status && status.found && status.loreRoot && (
          <div className="rounded-md border border-green-500/40 bg-green-500/5 p-3 text-xs">
            <div className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-300">
              <CheckCircle2 className="h-4 w-4" />
              Lore folder ready ({SOURCE_LABEL[status.source]}).
            </div>
            <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <dt className="font-medium">Lore folder</dt>
              <dd className="break-all"><code>{status.loreRoot}</code></dd>
              <dt className="font-medium">Chronicles</dt>
              <dd className="break-all"><code>{status.sessionsDir}</code></dd>
              <dt className="font-medium">Cleaned transcripts</dt>
              <dd className="break-all"><code>{status.transcriptsDir ?? joinPath(status.loreRoot, 'Transcripts')}</code></dd>
              <dt className="font-medium">Saved runs</dt>
              <dd className="break-all"><code>{joinPath(status.loreRoot, '.tomes', 'chronicle-library')}</code></dd>
              <dt className="font-medium">Existing sessions</dt>
              <dd>{status.sessionsCount ?? 0} <code>.docx</code> file{status.sessionsCount === 1 ? '' : 's'}</dd>
              <dt className="font-medium">Writable</dt>
              <dd>{status.writable ? 'yes' : <span className="text-amber-600">no — fix folder permissions before saving</span>}</dd>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              Each finished run's cleaned transcript is saved automatically to
              <code className="mx-1">Transcripts/&lt;campaign&gt;/Session-NN-&lt;date&gt;-transcript.md</code>.
              On a finished chronicle, hit <em>Save to Tusk's Lore</em> to write
              <code className="mx-1">Sessions/&lt;campaign&gt;/Session-NN-&lt;date&gt;-&lt;full|condensed&gt;.docx</code>.
            </p>
            {status.notes && status.notes.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-amber-700 dark:text-amber-300">
                {status.notes.map((note, i) => (
                  <li key={i}>• {note}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!error && status && !status.found && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
            <div className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              No lore folder chosen yet.
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Choose the folder below. Tomes saves its chronicles there and
              Tusk's Vault reads it. Tomes adds a <code>tusks-lore.json</code>{' '}
              marker and a <code>Sessions/</code> folder, and leaves everything
              already in the folder alone.
            </p>
            {status.notes && status.notes.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                {status.notes.map((note, i) => (
                  <li key={i}>• {note}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!error && status && (
          <div className="space-y-2 rounded-md border p-3 text-xs">
            <div className="text-sm font-medium">Where your lore folder lives</div>
            <p className="text-muted-foreground">
              Pick a folder, with any name. The folder you pick is the lore
              folder: Tomes saves into it, adding only its own files. To move
              your existing lore, move the folder first, then choose it here.
              Tusk's Vault on this computer follows the folder chosen here.
            </p>
            {status.source === 'env' && (
              <p className="text-amber-700 dark:text-amber-300">
                TUSKS_LORE_DIR is set, so it wins over a folder chosen here.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={browse}>
                <FolderOpen className="mr-2 h-4 w-4" />
                Choose folder…
              </Button>
              {!typing && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setTyping(true)}>
                  Type a path
                </Button>
              )}
              {status.source === 'chosen' && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={reset}>
                  <RotateCcw className="mr-2 h-4 w-4" />
                  Forget this folder
                </Button>
              )}
            </div>
            {typing && (
              <div className="flex gap-2">
                <Input
                  aria-label="Lore folder path"
                  placeholder="Full path, for example G:\My Drive\Campaign Lore"
                  value={typedPath}
                  onChange={(e) => setTypedPath(e.target.value)}
                />
                <Button size="sm" variant="outline" disabled={busy || !typedPath.trim()} onClick={checkTyped}>
                  Check
                </Button>
              </div>
            )}
            {pending && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2">
                <p>
                  Tomes will save to{' '}
                  <code className="break-all">{pending.preview.target}</code>
                  {pending.preview.action === 'use'
                    ? ', a folder already set up for Tusk\'s Lore.'
                    : '. It adds a tusks-lore.json marker and a Sessions folder, and leaves everything already there alone.'}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" disabled={busy} onClick={confirm}>
                    {pending.preview.action === 'use' ? 'Use this folder' : 'Set up this folder'}
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
