// Backup, in Settings: back up now, see how the last one went, and bring a
// backup back. The work runs on the server and is followed here, so closing
// the page never stops it.

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, HardDriveDownload, Undo2 } from 'lucide-react'
import type { BackupConsent, BackupPoint, BackupProblem, BackupStatus, RestorePreview } from '@shared/contracts/backup'
import type { KeptInside } from '@shared/contracts/keptInside'
import { apiJson } from '@shared/engine/platform/apiClient'
import { formatBytes } from '@shared/lib/format'
import { StartLine } from '@/platform/components/StartLine'
import { useSwitch } from '@/platform/hooks/useSwitch'
import { formatAbsolute, formatAgo } from '@/platform/lib/relativeTime'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Progress } from '@/platform/ui/progress'
import {
  backupLine,
  checkBackup,
  files,
  getBackupStatus,
  listBackups,
  previewLines,
  restoreLines,
  some,
  startBackup,
  startRestore,
  stopBackup,
  YES_TO,
} from '../lib/backup'

const RUNNING = { backup: 'Backing up', preview: 'Checking the backup', restore: 'Bringing it back' } as const
const SHOWN = 5

export function BackupCard() {
  const [status, setStatus] = useState<BackupStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** What the backup that is asking now has been told yes to. */
  const [consent, setConsent] = useState<BackupConsent>({})
  const [points, setPoints] = useState<BackupPoint[] | null>(null)
  const [asking, setAsking] = useState(false)

  /** Ask the server for something, and show the status it answers with. */
  const ask = useCallback(async (request: () => Promise<BackupStatus>) => {
    setAsking(true)
    setError(null)
    try {
      setStatus(await request())
    } catch (err) {
      setError((err as Error).message)
      // It may have been refused because something is running by itself.
      await getBackupStatus().then(setStatus).catch(() => {})
    } finally {
      setAsking(false)
    }
  }, [])

  useEffect(() => void ask(getBackupStatus), [ask])

  const running = status?.running ?? null
  useEffect(() => {
    let gone = false
    // One that is not answered is asked again: the work goes on either way. With
    // nothing running, a backup may still start by itself, or fail.
    const timer = setInterval(() => void getBackupStatus().then((next) => !gone && setStatus(next)).catch(() => {}), running ? 1000 : 30_000)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [running])

  const outcome = running ? null : (status?.outcome ?? null)
  // How the last press ended says it all only if that was a backup.
  const stopped = running ? null : (outcome?.problem ?? (outcome?.job === 'backup' ? null : status?.problem))
  // With no folder to copy to, that says it all (CopyFolder).
  const problem = status?.inside && !status.inside.copyFolder ? null : stopped
  const busy = asking || running !== null
  const noFolder = status?.inside?.copyFolder === ''

  /** `yes` answers the question on the screen. It counts for that one and the
   *  ones that follow it, never for a backup started afresh. */
  function backUp(yes?: BackupConsent) {
    const given = yes ? { ...(outcome?.problem ? consent : {}), ...yes } : {}
    setConsent(given)
    setPoints(null)
    void ask(() => startBackup(given))
  }

  async function showBackups() {
    setError(null)
    try {
      setPoints(await listBackups())
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const question = problem && !(outcome?.problem && outcome.job !== 'backup') ? YES_TO[problem.code] : undefined
  const progress = status?.progress
  const percent = progress ? Math.floor((100 * progress.done) / progress.total) : null
  return (
    <Card>
      <CardHeader>
        <CardTitle>Backup</CardTitle>
        <CardDescription>
          A copy of your recordings, chronicles, transcripts, names, voices and settings, as ordinary files you can open
          without Tomes. Open <strong>Contents.html</strong> in the folder to find every session's recording, transcripts and
          chronicles. When a file changes, its earlier version is kept.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {status && !running && (!noFolder || status.lastFinishedAt) && <Standing status={status} explained={!!problem} />}
        {status?.inside && !running && <CopyFolder key={status.inside.copyFolder} inside={status.inside} />}
        {running && (
          <div className="space-y-2" role="status">
            <p>
              {RUNNING[running]}
              {percent === null ? '…' : `, ${percent}%`}. You can close this page: it carries on.
            </p>
            <Progress value={percent} aria-label={RUNNING[running]} />
            <Button variant="outline" size="sm" disabled={asking} onClick={() => void ask(stopBackup)}>
              Stop
            </Button>
          </div>
        )}
        {error && <Warning>{error}</Warning>}
        {problem && !running && (
          <Problem problem={problem}>
            {question && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => (!question.sure || confirm(question.sure)) && backUp(question.consent)}>
                {question.label}
              </Button>
            )}
          </Problem>
        )}
        {outcome?.backup && <Good>{backupLine(outcome.backup)}</Good>}
        {status && !running && !noFolder && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => backUp()}>
              <HardDriveDownload className="mr-2 h-4 w-4" />
              Back up now
            </Button>
            <Button variant="outline" size="sm" disabled={busy} aria-expanded={points !== null} onClick={() => (points ? setPoints(null) : void showBackups())}>
              <Undo2 className="mr-2 h-4 w-4" />
              Bring something back
            </Button>
          </div>
        )}
        {status && !noFolder && <NotesCopy />}
        {outcome?.preview && (
          <Preview
            key={outcome.preview.token}
            preview={outcome.preview}
            busy={busy}
            onCheck={(choice) => void ask(() => checkBackup({ ...at(outcome.preview!.point), ...choice }))}
            onRestore={(acceptMissing) => {
              const { point, includeRemoved, includeOlder, token } = outcome.preview!
              void ask(() => startRestore({ ...at(point), includeRemoved, includeOlder, acceptMissing, token }))
            }}
          />
        )}
        {outcome?.restore && outcome.restore.notBack.length > 0 && (
          <Warning>
            <p>These could not be brought back. You can try again, or choose an older backup.</p>
            <p className="break-words text-xs">{some(outcome.restore.notBack)}</p>
          </Warning>
        )}
        {outcome?.restore && restoreLines(outcome.restore).length > 0 && (
          <Good>
            {restoreLines(outcome.restore).join(' ')}
            {outcome.restore.added + outcome.restore.keptBoth > 0 && (
              <>
                {' '}
                Reload the page to see it everywhere.{' '}
                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => window.location.reload()}>
                  Reload
                </Button>
              </>
            )}
          </Good>
        )}
        {points && !running && <Points points={points} busy={busy} onPick={(point) => {
          setPoints(null)
          void ask(() => checkBackup({ ...at(point), includeRemoved: false, includeOlder: false }))
        }} />}
        {status && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">What a backup leaves out</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {status.leftOut.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  )
}

const at = ({ place, record }: Pick<BackupPoint, 'place' | 'record'>) => ({ place, record })

/** Everything is inside Docker: which folder holds the second copy, or why
 *  there should be one and how to name it. */
function CopyFolder({ inside }: { inside: KeptInside }) {
  if (inside.copyFolder)
    return (
      <>
        <p>
          Your second copy goes to <span className="break-all font-medium">{inside.copyFolder}</span>.
        </p>
        <details>
          <summary className="cursor-pointer text-muted-foreground">Use another folder</summary>
          <div className="mt-3">
            <StartLine inside={inside} which="copy" />
          </div>
        </details>
      </>
    )
  return (
    <>
      <Warning>
        {inside.copyFolderBefore ? (
          <p>
            Tomes was started without the folder for your second copy, <span className="break-all">{inside.copyFolderBefore}</span>, so
            nothing new is copied to it. What is in it stays.
          </p>
        ) : (
          <p>Your work is only inside Docker. If Docker or its data is removed from this computer, your work goes with it.</p>
        )}
      </Warning>
      <p>
        Keep a second copy in a folder of yours, best one that Google Drive, OneDrive or Dropbox copies online. Tomes fills it by itself
        from then on. If the folder holds an earlier backup, you can bring that back here.
      </p>
      <p className="text-xs text-muted-foreground">
        With Google Drive, make an ordinary folder on your computer and add it in Google Drive's own app. Docker may not be able to save
        into the drive that app makes.
      </p>
      <StartLine inside={inside} which="copy" />
    </>
  )
}

/** The person's own notes go along only when they say so. */
function NotesCopy() {
  const [saved, setSaved] = useState<boolean | null>(null)
  useEffect(() => {
    let gone = false
    void apiJson<{ copyNotes?: boolean }>('/api/settings', { errorMode: 'status' })
      .then((s) => !gone && setSaved(s.copyNotes === true))
      .catch(() => {})
    return () => void (gone = true)
  }, [])
  if (saved === null) return null
  return <NotesTick saved={saved} onSaved={setSaved} />
}

function NotesTick({ saved, onSaved }: { saved: boolean; onSaved: (on: boolean) => void }) {
  const { on, busy, set } = useSwitch('copyNotes', saved, onSaved)
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" checked={on} disabled={busy} onChange={(e) => void set(e.target.checked)} />
      <span>
        Keep a copy of my notes there too
        <span className="block text-xs text-muted-foreground">
          The next backup copies everything in your notes folder but hidden files, and later ones only what changed. Tomes never changes
          your notes, and what you change in the copy stays in the copy. No copy is made when one of the two folders is inside the other.
        </span>
      </span>
    </label>
  )
}

/** Whether there is a backup, and how much it protects against. */
function Standing({ status, explained }: { status: BackupStatus; explained: boolean }) {
  return (
    <div className="space-y-1">
      {status.lastFinishedAt ? (
        <p title={formatAbsolute(status.lastFinishedAt)}>
          Last complete backup: {formatAgo(status.lastFinishedAt)}
          {/* What is in the way says so itself, just below. */}
          {status.overdue && !explained && '. The next one is overdue'}.
        </p>
      ) : (
        <p>{status.inside && !explained ? 'Tomes makes the first copy within a few minutes.' : 'There is no complete backup yet.'}</p>
      )}
      {status.inside?.copyFolder !== '' && (
        <p className="text-xs text-muted-foreground">
          {status.on || status.inside
            ? 'Tomes also backs up by itself, once a day and a few minutes after you finish something.'
            : 'After the first one, Tomes also backs up by itself, once a day and a few minutes after you finish something.'}
          {status.sameFolder &&
            ' The backup goes into your Output folder. If that folder is only on this computer, losing the computer loses both, so choose one that Google Drive, OneDrive or Dropbox copies. Your chronicles and transcripts are in that folder already: change or delete one, and the folder has it that way too. Tomes keeps the older version on this computer only.'}
        </p>
      )}
    </div>
  )
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 text-amber-700 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function Good({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex items-start gap-2 text-green-700 dark:text-green-300">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
      <div>{children}</div>
    </div>
  )
}

function Problem({ problem, children }: { problem: BackupProblem; children?: ReactNode }) {
  return (
    <Warning>
      <p>{problem.message}</p>
      {problem.files?.length ? <p className="break-words text-xs">{some(problem.files, problem.fileCount)}</p> : null}
      {children}
    </Warning>
  )
}

function Points({ points, busy, onPick }: { points: BackupPoint[]; busy: boolean; onPick: (point: BackupPoint) => void }) {
  const [all, setAll] = useState(false)
  if (!points.length) return <p>There is no backup in this folder yet.</p>
  const others = points.some((p) => !p.thisComputer)
  return (
    <div className="space-y-2">
      <p>Choose a backup. Tomes shows what it would do before anything changes.</p>
      {others && <p className="text-xs text-muted-foreground">More than one computer backs up here. To bring everything back, take the newest of each.</p>}
      <ul className="divide-y divide-border rounded-md border border-border">
        {(all ? points : points.filter((p, i) => i < SHOWN || p.newestOfItsComputer)).map((p) => (
          <li key={`${p.place}/${p.record}`} className="flex flex-wrap items-center justify-between gap-2 p-2">
            <div>
              <div>{formatAbsolute(p.createdAt)}</div>
              <div className="text-xs text-muted-foreground">
                {files(p.files)}, {formatBytes(p.bytes)}
                {p.place !== 'main' && ' · chronicles and transcripts only, kept on this computer'}
                {others && (p.thisComputer ? ' · this computer' : ` · another computer (${p.computer.slice(0, 4)})`)}
                {p.place === 'main' && p.newestOfItsComputer && ' · newest'}
              </div>
            </div>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onPick(p)}>
              See what it brings back
            </Button>
          </li>
        ))}
      </ul>
      {!all && points.length > SHOWN && (
        <Button variant="ghost" size="sm" onClick={() => setAll(true)}>
          Show all {points.length}
        </Button>
      )}
    </div>
  )
}

function Preview({ preview, busy, onCheck, onRestore }: {
  preview: RestorePreview
  busy: boolean
  onCheck: (choice: Pick<RestorePreview, 'includeRemoved' | 'includeOlder'>) => void
  onRestore: (acceptMissing: boolean) => void
}) {
  const { includeRemoved, includeOlder } = preview
  const incomplete = preview.damaged.length > 0 || preview.noPlace > 0
  return (
    <div className="space-y-2 rounded-md border border-border p-3">
      <p className="font-medium">The backup of {formatAbsolute(preview.point.createdAt)}</p>
      <ul className="list-disc space-y-1 pl-5">
        {previewLines(preview).map((line) => (
          <li key={line} className="break-words">{line}</li>
        ))}
      </ul>
      {preview.removedInApp > 0 && (
        <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => onCheck({ includeRemoved: !includeRemoved, includeOlder })}>
          {includeRemoved ? 'Leave out' : 'Also bring back'} {files(preview.removedInApp)} no longer in Tomes
        </Button>
      )}
      {(preview.older + preview.written > 0 || includeOlder) && (
        <Button variant="link" size="sm" className="block h-auto p-0" disabled={busy} onClick={() => onCheck({ includeRemoved, includeOlder: !includeOlder })}>
          {includeOlder ? 'Leave out what you have a later version of' : 'Also bring these back, beside what you have'}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">Nothing you have is deleted.</p>
      <Button size="sm" disabled={busy} onClick={() => onRestore(incomplete)}>
        {incomplete ? 'Bring back the rest' : 'Bring it back'}
      </Button>
    </div>
  )
}
