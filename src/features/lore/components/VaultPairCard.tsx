// Surface the Tusk's Vault pairing status on the Settings tab. Polls
// the /api/vault/pair endpoint on mount and on Refresh.
//
// When paired, shows the resolved Vault root + Lore directory and
// reassures the user that chronicle export will work. When not paired,
// shows the lookup paths tried so the user can fix it (most often by
// moving the Vault checkout next to the Tomes checkout, or setting
// TUSKS_VAULT_DIR in .env).

import {
  AlertTriangle,
  BookHeart,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/platform/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/platform/ui/card'
import { Card as DeskCard, Status } from '@/platform/desk'
import { AddOn } from '@/platform/components/AddOn'
import { useSwitch } from '@/platform/hooks/useSwitch'
import { saveSettings } from '@/platform/lib/saveSettings'
import { usePairedVault } from '../hooks/usePairedVault'

export function VaultPairCard() {
  const pair = usePairedVault()
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <BookHeart className="h-5 w-5 text-violet-500" />
            Paired with Tusk's Vault
          </CardTitle>
          <CardDescription>
            Tusk's Vault is the sister project — a NotebookLM-style lore
            assistant for your campaign that lives in your Discord. If
            you set it up with Tomes, finished chronicles can be pushed into Vault's Lore folder with one
            click and Vault will cite them when players ask in-game
            questions.{' '}
            <a
              href="https://github.com/KochiTusker/Tusks-Vault"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline underline-offset-2"
            >
              View Tusk's Vault on GitHub
              <ExternalLink className="h-3 w-3" />
            </a>
          </CardDescription>
        </div>
        <Redetect {...pair} />
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Found {...pair} />
      </CardContent>
    </Card>
  )
}

/** The same in the Desk look: a switch, and what it found. */
export function VaultLinkAddOn() {
  const pair = usePairedVault()
  const { on, busy, set } = useSwitch('vaultLink', pair.status?.link === 'on')
  const title = "Link with Tusk's Vault"
  if (pair.status?.link === 'by-folder')
    return (
      <DeskCard title={title}>
        <p>{pair.status.notes}</p>
      </DeskCard>
    )
  if (pair.error)
    return (
      <DeskCard title={title}>
        <Found {...pair} />
        <Redetect {...pair} />
      </DeskCard>
    )
  return (
    <AddOn
      title={title}
      about="Send a finished chronicle to Vault, where your players can ask about it."
      on={on}
      busy={busy || pair.status === null}
      onSwitch={(next) => void set(next)}
    >
      <p>
        You&apos;ll see it as <strong>Send to Vault</strong>, on a finished chronicle and under <strong>More</strong> on a
        session in your Library.
      </p>
      {pair.status?.paired ? (
        <>
          <Status tone={pair.status.loreDirWritable ? 'good' : 'warn'}>
            {pair.status.loreDirWritable ? 'Vault found' : "Vault found, but Tomes can't save to its folder"}
          </Status>
          <p className="text-muted-foreground">
            Chronicles go to <code className="break-all">{pair.status.loreDir}</code>
          </p>
        </>
      ) : (
        <Found {...pair} />
      )}
      <Redetect {...pair} />
    </AddOn>
  )
}

type Pair = ReturnType<typeof usePairedVault>

const Redetect = ({ loading, refresh }: Pair) => (
  <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading} aria-label="Re-detect Tusk's Vault">
    {loading ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1 h-4 w-4" />}
    {loading ? 'Detecting…' : 'Re-detect'}
  </Button>
)

/** The Vault that was found, or what to do when there is none. */
function Found({ status, error }: Pair) {
  return (
    <>
        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            Couldn't check pair status: {error}
          </div>
        )}
        {!error && status && status.paired && (
          <div className="rounded-md border border-green-500/40 bg-green-500/5 p-3 text-xs">
            <div className="flex items-center gap-2 text-sm font-medium text-green-700 dark:text-green-300">
              <CheckCircle2 className="h-4 w-4" />
              Vault detected ({status.source === 'env' ? 'via TUSKS_VAULT_DIR' : 'sibling directory'}).
            </div>
            <dl className="mt-2 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <dt className="font-medium">Vault root</dt>
              <dd className="break-all"><code>{status.vaultRoot}</code></dd>
              <dt className="font-medium">Lore drop folder</dt>
              <dd className="break-all"><code>{status.loreDir}</code></dd>
              <dt className="font-medium">Writable</dt>
              <dd>{status.loreDirWritable ? 'yes' : <span className="text-amber-600">no — fix folder permissions before exporting</span>}</dd>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              Tomes pushes chronicles to{' '}
              <code className="break-all">{status.loreDir}/Tomes/&lt;campaign&gt;/&lt;file&gt;.md</code>{' '}
              when you click <em>Send to Vault</em> on a finished
              chronicle. Vault picks them up automatically on its
              Knowledge tab.
            </p>
          </div>
        )}
        {status?.link === 'off' && (
          <p className="flex flex-wrap items-center gap-2">
            The link is switched off.
            <Button variant="outline" size="sm" onClick={() => void saveSettings({ vaultLink: true })}>
              Switch it on
            </Button>
          </p>
        )}
        {!error && status && !status.paired && status.link !== 'off' && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
            <div className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4" />
              Vault not detected.
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              Install Tusk's Vault where Tomes can find it, then press Re-detect.{' '}
              <a
                href="https://kochitusker.github.io/Tusks-Tomes/docs/extras/tusks-vault/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-2"
              >
                How the two fit together
                <ExternalLink className="h-3 w-3" />
              </a>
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
    </>
  )
}

/** Desk's Campaign page: which Vault this campaign's chronicles can go to.
 *  Nothing until there is one; pairing is in Settings, under Add-ons. */
export function PairedVaultLine() {
  const { status } = usePairedVault()
  if (!status?.paired) return null
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm">
      <CheckCircle2 className="h-4 w-4 text-green-700 dark:text-green-300" aria-hidden />
      <strong>Paired with Tusk&apos;s Vault.</strong>
      <span className="break-all text-muted-foreground">{status.loreDir}</span>
    </p>
  )
}
