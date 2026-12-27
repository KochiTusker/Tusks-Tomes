// The Folders card: the two folders Tomes works with, together, each with its
// own Change…, and Refresh beside the one that is read.
//
//   Input folder   what the AI reads for grounding (names, lore). An Obsidian
//                  vault or any folder of files. Tomes never writes into it.
//   Output folder  where Tomes saves its Word chronicles (and cleaned
//                  transcripts and saved runs). A synced drive works. It is a
//                  real folder on the owner's disk: in Docker it is the folder
//                  mounted from the computer, named here by its host path.
//
// On a computer with a folder window of its own (the desktop install) the
// Input folder is read in place. Where Tomes has none (Docker, a cloud host)
// the browser's window is used and Tomes keeps a copy, which Refresh brings
// up to date by sending only the notes that changed.
//
// A folder that can't be found is said to be missing, never read as one whose
// notes were all deleted, and one that looks like a different folder is asked
// about before anything is replaced.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, FolderOpen, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { FoldersToRead } from './FoldersToRead'
import { FlameLoader } from '../../../platform/components/FlameLoader'
import { StartLine } from '../../../platform/components/StartLine'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { readNotesAgain, refreshLoreDocuments, useLoreDocuments } from '@/features/lore/hooks/useLoreDocuments'
import { useNotesFolder } from '@/features/lore/hooks/useNotesFolder'
import { changesText, differentFolderText, type NotesChanges } from '../../../../shared/contracts/notesChanges'
import { loreProblemText } from '../../../../shared/contracts/loreProblem'
import { loreCampaign } from '@shared/engine/lore/loreCampaign'
import { forgetAliasIndex } from '@shared/engine/lore/aliasIndexClient'
import {
  allowReading,
  chooseFolderInBrowser,
  isFolderGone,
  pickInputFolder,
  rememberedFolder,
  syncFolderToTomes,
  type AskDifferent,
  type CopyProgress,
  type SyncResult,
} from '@/features/lore/lib/browserFolder'
import {
  getInputFolder,
  inputFolderLabel,
  refreshInputFolder,
  setInputFolder,
  type FolderRead,
  type InputFolderStatus,
} from '@/features/lore/lib/inputFolder'
import {
  chooseLoreLocation,
  getLoreStatus,
  pickLoreLocation,
  type LoreChoicePreview,
  type LoreStatus,
} from '@/features/lore/lib/lore'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import { DESK, placeName } from '@/platform/lib/look'
import { startVaultMapPass } from '@/features/lore/lib/vaultMap'

type PendingOutput = { path: string; preview: Extract<LoreChoicePreview, { ok: true }> }

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })

function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return DAY.format(new Date(iso))
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

const nothingToRead = ({ kind }: InputFolderStatus) =>
  kind === 'obsidian-vault'
    ? 'nothing to read: Tomes reads Markdown (.md) notes in a vault'
    : 'nothing to read: Tomes reads Markdown, text, PDF and Word files'

/** What Tomes says before the browser's folder window opens. */
const WINDOW_TIP = 'folder-window'

/** The line under the Input folder's path. */
function InputLine({ input }: { input: InputFolderStatus }) {
  if (!input.set) {
    return (
      <p className="text-xs text-muted-foreground">
        {loreCampaign()
          ? 'No Input folder chosen for this campaign. Tomes reads the folder it saves to, and nothing saved for another campaign.'
          : 'No Input folder chosen. Tomes reads the documents in your Output folder.'}
      </p>
    )
  }
  if (input.missing) return null
  const parts: string[] = [input.kind === 'obsidian-vault' ? 'Obsidian vault' : 'Folder']
  if (input.count !== null) {
    parts.push(input.kind === 'obsidian-vault' ? plural(input.count, 'note') : plural(input.count, 'document'))
  } else if (input.counting) {
    parts.push(input.kind === 'obsidian-vault' ? 'counting notes…' : 'counting documents…')
  }
  if (input.kind === 'obsidian-vault' && input.mapBuiltAt) parts.push(`map built ${DAY.format(new Date(input.mapBuiltAt))}`)
  parts.push(input.browserCopy ? 'copy kept by Tomes' : 'read in place, no copy')
  if (input.count === 0) parts.push(nothingToRead(input))
  return (
    <p className={`flex items-center gap-1.5 text-xs ${input.count === 0 ? 'text-amber-700 dark:text-amber-300' : 'text-green-700 dark:text-green-300'}`}>
      {input.count === 0 ? <AlertTriangle className="h-3.5 w-3.5" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
      {parts.join(' · ')}
    </p>
  )
}

function Notice({ role, children }: { role: 'alert' | 'status'; children: ReactNode }) {
  return (
    <div role={role} className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
      {children}
    </div>
  )
}

type Question = {
  changes: NotesChanges
  answer: (use: boolean) => void
}

const leftUnasked = () =>
  toast.warning(`That folder looks different from the notes you had, so nothing was changed. Open the ${placeName('folders')} to choose again.`)

/** Both folders, or in Settings the one Tomes saves to. `campaign` is the open
 *  one's name, when campaigns are kept apart; `onOtherCampaign` goes to where
 *  another is made. */
export function FoldersCard({ only, campaign, onOtherCampaign }: { only?: 'output'; campaign?: string; onOtherCampaign?: () => void }) {
  const { input, error: inputError, news, show, load } = useNotesFolder()
  const [output, setOutput] = useState<LoreStatus | null>(null)
  const [outputError, setOutputError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<CopyProgress | null>(null)
  // The browser sends the notes, so a copy stops with the page.
  useAskBeforeLeaving(progress !== null)
  const [question, setQuestion] = useState<Question | null>(null)
  /** What the last read on this page found: null when nothing had changed. */
  const [found, setFound] = useState<{ text: string | null } | null>(null)
  const [pending, setPending] = useState<PendingOutput | null>(null)
  const unread = useLoreDocuments().problems ?? []

  const error = inputError ?? outputError
  /** The read going on now. A ref, because a button of the question it asks
   *  starts the next one as soon as it ends. */
  const reading = useRef<Promise<void> | null>(null)

  useEffect(() => {
    getLoreStatus().then(setOutput, (err: Error) => setOutputError(err.message))
  }, [])

  // Gone with the page: a question nobody can answer any more is a no.
  const asked = useRef<Question | null>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
      if (asked.current) leftUnasked()
      asked.current?.answer(false)
    }
  }, [])
  const ask: AskDifferent = (changes) =>
    new Promise<boolean>((resolve) => {
      if (!here.current) {
        leftUnasked()
        return resolve(false)
      }
      const next: Question = {
        changes,
        answer: (use) => {
          asked.current = null
          setQuestion(null)
          resolve(use)
        },
      }
      asked.current = next
      setQuestion(next)
    })

  /** One thing at a time with the Input folder; a second press does nothing. */
  async function readFolder(what: string, work: () => Promise<void>) {
    if (reading.current) return
    setBusy(true)
    const run = work()
      .catch((err: Error) => {
        toast.error(`${what}: ${err.message}`)
      })
      .finally(() => {
        reading.current = null
        setBusy(false)
        setProgress(null)
      })
    reading.current = run
    await run
  }

  /** Answer the question with a no, and choose a folder instead. */
  async function chooseAnother() {
    question?.answer(false)
    await reading.current
    await changeInput()
  }

  /** What follows reading the Input folder: what grounding sees changed. */
  const afterRead = useCallback(async (status: InputFolderStatus, changes: NotesChanges | null | undefined) => {
    show(status)
    setFound(changes ? { text: changesText(changes) } : null)
    forgetAliasIndex()
    // Reloading every note for the Chronicle tab takes seconds on a big vault.
    // It carries on in the background; the card is done when the folder is read.
    void refreshLoreDocuments()
    // The pass asks the AI only when there is no map yet, or the folders changed.
    if (status.kind === 'obsidian-vault') startVaultMapPass()
  }, [show])

  /** Other folders of it are read now: the names and notes grounding sees. */
  const foldersChanged = useCallback(async () => {
    void readNotesAgain()
    const status = await getInputFolder()
    show(status)
    if (status.kind === 'obsidian-vault') startVaultMapPass()
  }, [show])

  const changeInput = () =>
    readFolder("Couldn't use that folder", async () => {
      const openThen = loreCampaign()
      let sent: SyncResult | null = null
      const picked = await pickInputFolder({
        onProgress: setProgress,
        // Long enough to still be there when the folder window closes.
        onUnavailable: (detail) => toast.info(detail, { id: WINDOW_TIP, duration: 30_000 }),
        send: async (folder, onProgress) => {
          toast.dismiss(WINDOW_TIP)
          sent = await syncFolderToTomes(folder, onProgress, ask, openThen)
          return sent
        },
      })
      if (!picked.ok) {
        if (picked.reason !== 'cancelled') toast.error(`Couldn't open the folder window: ${picked.detail ?? picked.reason}`)
        return
      }
      // A copy is in use once it is sent; a folder on this computer is only named.
      const copied = sent as SyncResult | null
      const status = copied?.status ?? (await setInputFolder(picked.path, openThen, ask))
      if (!status) return
      await afterRead(status, copied ? copied.changes : (status as FolderRead).read)
      if (status.count === 0) toast.warning(`Input folder: ${status.name}, ${nothingToRead(status)}.`)
      else toast.success(`Input folder: ${status.name}`)
      if (picked.skipped) toast.warning(`${plural(picked.skipped, 'note')} left out (past the limits).`)
    })

  /** Back to the folder Tomes was started with. */
  const readMounted = (folder: string) =>
    readFolder("Couldn't use that folder", async () => {
      const status = await setInputFolder(folder, loreCampaign(), ask)
      if (!status) return
      await afterRead(status, status.read)
      toast.success(`Input folder: ${inputFolderLabel(status)}`)
    })

  const stopUsingInput = () =>
    readFolder("Couldn't stop using the folder", async () => {
      const status = await setInputFolder('')
      if (!status) return
      show(status)
      setFound(null)
      forgetAliasIndex()
      await refreshLoreDocuments()
      toast.success('Tomes no longer uses an Input folder. It reads your Output folder instead.')
    })

  const refreshInput = () =>
    readFolder("Couldn't read the folder", async () => {
      if (!input?.set) return
      if (input.browserCopy) {
        // The browser's folder, read again: the remembered one when this
        // browser kept it (it asks to allow reading), otherwise choose it again.
        const openThen = loreCampaign()
        let folder = await rememberedFolder(input.name)
        if (folder && !(await allowReading(folder))) folder = null
        folder ??= await chooseFolderInBrowser()
        if (!folder) return
        let result
        try {
          result = await syncFolderToTomes(folder, setProgress, ask, openThen)
        } catch (err) {
          if (!isFolderGone(err)) throw err
          show(input, { state: 'gone' })
          return
        }
        if (!result) {
          toast.info(`Nothing was changed. Tomes still reads every file it had from ${input.name}.`)
          return
        }
        await afterRead(result.status, result.changes)
        if (result.skipped) toast.warning(`${plural(result.skipped, 'note')} left out (past the limits).`)
      } else {
        const status = await refreshInputFolder(ask)
        if (!status) return void (await load())
        if (status.missing) show(status)
        else await afterRead(status, status.read)
      }
      setOutput(await getLoreStatus())
    })

  async function changeOutput() {
    if (busy) return
    setBusy(true)
    try {
      const result = await pickLoreLocation()
      if (result.ok) {
        if (result.preview.ok) setPending({ path: result.path, preview: result.preview })
        else toast.error(result.preview.error)
      } else if (result.reason === 'unavailable') {
        toast.error(
          result.detail?.trim() ||
            "Tomes can't open a folder window here. Set the folder when you start Tomes (see Help, Configuration), then restart.",
        )
      } else if (result.reason === 'error') {
        toast.error(`Couldn't open the folder window: ${result.detail ?? 'unknown error'}`)
      }
    } catch (err) {
      toast.error(`Couldn't open the folder window: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  async function confirmOutput() {
    if (!pending) return
    setBusy(true)
    try {
      const next = await chooseLoreLocation(pending.path)
      setOutput(await getLoreStatus())
      setPending(null)
      // With no Input folder, the Output folder is what Tomes reads.
      await refreshLoreDocuments()
      toast.success(`Tomes now saves to ${next.loreRoot}`)
    } catch (err) {
      toast.error(`Couldn't use that folder: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  // Set by the Docker launchers: Tomes there sees its Output folder as a
  // mounted path, and the owner knows it by its place on their own disk.
  const hostLabel = input?.outputHostLabel ?? ''
  // Everything is kept in Tomes' own storage: there is no folder to show.
  const inside = output?.inside
  /** What the pasted line was given, for a new line with another folder. */
  const started = inside ?? output?.byLine
  /** The open campaign's own folder, which its chronicles go to. */
  const own = campaign && output?.campaign ? output.campaign : null
  const inHost = own?.within && hostLabel ? `${hostLabel}${hostLabel.includes('\\') ? '\\' : '/'}${own.within}` : null

  const readLine =
    input?.set && !input.missing && input.readAt
      ? `Last read ${ago(input.readAt)}${found ? `: ${found.text ?? 'nothing had changed'}` : ''}.`
      : null
  /** Busy with the folder, not waiting for an answer about it. */
  const working = busy && !question
  const changed = !busy && news.changes ? changesText(news.changes) : null

  return (
    <Card className="desk:border-0 desk:bg-transparent desk:shadow-none">
      <CardHeader className="desk:p-0 desk:pb-5">
        <CardTitle className="desk:hidden flex items-center gap-2">
          <FolderOpen className="h-5 w-5 text-amber-500" />
          Folders
        </CardTitle>
        <CardDescription>
          {only === 'output'
              ? 'The folder your finished chronicles go to.'
              : 'One folder Tomes reads, one folder Tomes saves to. Tomes never writes into the Input folder.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm desk:space-y-5 desk:p-0">
        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs text-destructive">
            Couldn't check the folders: {error}
          </div>
        )}

        <div className="space-y-3">
        {only !== 'output' && (
        <section className="space-y-1.5 rounded-md border p-3 desk:space-y-3 desk:rounded-xl desk:bg-card desk:p-5" aria-label="Input folder">
          <div className="flex items-baseline gap-2 desk:block">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-emerald-600 dark:text-emerald-400 desk:text-foreground">
              Input folder
            </h3>
            <span className="text-xs text-muted-foreground">your campaign notes, for names and lore (read, never changed)</span>
          </div>
          <div className="flex items-center justify-between gap-3 desk:flex-wrap">
            <code className="min-w-0 break-all text-sm">{input?.set ? inputFolderLabel(input) : 'Not chosen'}</code>
            <Button size="sm" variant={DESK ? 'outline' : 'default'} disabled={busy} onClick={changeInput}>
              {input && !input.set ? 'Choose folder…' : 'Change…'}
            </Button>
          </div>
          {input && <InputLine input={input} />}
          {input?.mountNotInUse && !question && (
            <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground desk:flex-wrap">
              <p className="min-w-0">
                Tomes was started with {input.mountNotInUse.label ? <code className="break-all">{input.mountNotInUse.label}</code> : 'a notes folder'}, and
                isn't reading it.
              </p>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void readMounted(input.mountNotInUse!.path)}>
                Read that folder
              </Button>
            </div>
          )}
          {started && (started.startLine || !started.notesFolder) && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">{started.notesFolder ? 'Read notes from another folder, without a copy' : 'Read my notes where they are, without a copy'}</summary>
              <div className="mt-2 space-y-2">
                <p>Change… keeps a copy of your notes in Tomes. This way Tomes reads the folder itself, and never writes into it.</p>
                <StartLine inside={started} which="notes" />
              </div>
            </details>
          )}
          {news.gone && !question && (
            <Notice role="alert">
              <p>
                Can't find your notes folder. It may have been moved or renamed, or be on a drive that isn't connected.
                Nothing has been deleted.{' '}
                {news.copied
                  ? 'Tomes still has the notes it read before, and uses those.'
                  : "Until Tomes finds it, new chronicles are written without these notes."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={changeInput}>
                  Show where it is now
                </Button>
              </div>
            </Notice>
          )}
          {changed && !news.gone && !question && (
            <Notice role="status">
              <p>
                {news.changes?.different
                  ? differentFolderText(news.changes, campaign)
                  : `Your notes have changed since Tomes last read them: ${changed}.${input?.browserCopy ? '' : ' A chronicle Tomes writes in the background uses them as they are now.'}`}
              </p>
              <Button size="sm" className="mt-2" disabled={busy} onClick={refreshInput}>
                Read them again
              </Button>
            </Notice>
          )}
          {question && (
            <Notice role="alert">
              <p>{differentFolderText(question.changes, campaign)}</p>
              <p className="mt-1">Nothing has changed yet, and your own folders are never changed.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" onClick={chooseAnother}>
                  {question.changes.sameFolder ? 'Show where they are now' : 'Choose another folder'}
                </Button>
                {!question.changes.sameFolder && onOtherCampaign && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      question.answer(false)
                      onOtherCampaign()
                    }}
                  >
                    Add it as a separate campaign
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => question.answer(true)}>
                  {question.changes.sameFolder ? "Use what's there now" : campaign ? `Use it for ${campaign}` : 'Use this folder'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => question.answer(false)}>
                  Keep what I had
                </Button>
              </div>
            </Notice>
          )}
          <div className="flex items-center justify-between gap-3 desk:flex-wrap">
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {progress && working
                ? progress.phase === 'reading'
                  ? 'Listing the folder…'
                  : `Sending ${progress.done} of ${progress.total} changed notes…`
                : input && !input.set
                  ? 'Once you choose a folder, Refresh reads it again after you change your notes.'
                  : readLine}
              {!busy && news.needs === 'ask' && ' To look for changes, your browser needs your permission again: press Refresh, then Allow.'}
              {!busy && news.needs === 'choose' && ' To look for changes, press Refresh and choose the folder again: this browser does not remember it.'}
            </p>
            {/* Not disabled while busy: a disabled button is drawn at half
                opacity, which made the label hard to read during a long
                refresh. readFolder ignores a second press instead. */}
            <Button variant="outline" size="sm" disabled={!input?.set} aria-busy={working} onClick={refreshInput}>
              {working ? <FlameLoader size={16} className="mr-1" /> : <RefreshCw className="mr-1 h-4 w-4" />}
              {working ? 'Refreshing…' : 'Refresh'}
            </Button>
          </div>
          {input?.set && !input.missing && (
            <FoldersToRead key={`${campaign ?? ''}|${input.path}`} seen={`${input.readAt}|${input.count}`} onSaved={foldersChanged} />
          )}
          {input?.set && (
            <Button size="sm" variant="ghost" className="-ml-2 h-7" disabled={busy} onClick={stopUsingInput}>
              Stop using this folder
            </Button>
          )}
        </section>
        )}

        <section className="space-y-1.5 rounded-md border p-3 desk:space-y-3 desk:rounded-xl desk:bg-card desk:p-5" aria-label="Output folder">
          <div className="flex items-baseline gap-2 desk:block">
            <h3 className="text-xs font-semibold uppercase tracking-widest text-emerald-600 dark:text-emerald-400 desk:text-foreground">
              Output folder
            </h3>
            <span className="text-xs text-muted-foreground">where Tomes saves Word chronicles</span>
          </div>
          <div className="flex items-center justify-between gap-3 desk:flex-wrap">
            <code className="min-w-0 break-all text-sm">
              {inside ? 'Inside Docker' : output?.found && output.loreRoot ? (own ? inHost ?? own.path : hostLabel || output.loreRoot) : 'Not chosen'}
            </code>
            {!hostLabel && !inside && (
              <Button size="sm" variant={DESK ? 'outline' : 'default'} disabled={busy} onClick={changeOutput}>
                Change…
              </Button>
            )}
          </div>
          {output?.byLine && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Save into another folder</summary>
              <div className="mt-2">
                <StartLine inside={output.byLine} which="output" />
              </div>
            </details>
          )}
          {hostLabel && !output?.byLine && (
            <p className="text-xs text-muted-foreground">
              In Docker, Tomes saves to the folder shown above. To use another folder, run{' '}
              <code>Choose-Output-Folder.bat</code> (Windows), <code>Choose Output Folder.command</code> (macOS) or{' '}
              <code>./tomes.sh choose-output</code> (Linux) beside the start launcher.
            </p>
          )}
          {inside ? (
            <p className="text-xs text-muted-foreground">
              {output?.writable === false ? (
                <span className="text-amber-700 dark:text-amber-300">Tomes can't save there right now: Docker may be out of space. </span>
              ) : null}
              Everything Tomes makes stays in its own storage in Docker, so there is nothing to choose. You can save any
              chronicle, transcript or recording to your computer.{' '}
              {inside.copyFolder ? (
                <>
                  A second copy of everything goes to <span className="break-all">{inside.copyFolder}</span>.
                </>
              ) : (
                <>It is safest to keep a second copy in a folder too: see Backup, under Settings, Storage and backup.</>
              )}
            </p>
          ) : output?.found && output.loreRoot ? (
            <p className="text-xs text-muted-foreground">
              {output.writable === false ? (
                <span className="text-amber-700 dark:text-amber-300">Not writable: fix the folder's permissions before saving. </span>
              ) : null}
              {plural(own ? own.sessionsCount : output.sessionsCount ?? 0, 'Word file')} in its <code>Sessions/</code>; cleaned transcripts go to{' '}
              <code>Transcripts/</code>. A folder in Google Drive or another synced drive works.
              {output.source === 'env' && !hostLabel ? " This folder was set when Tomes was started, and that setting wins over a folder chosen here." : ''}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Choose a folder so Tomes can save chronicles. Tomes adds a <code>tusks-lore.json</code> marker and a{' '}
              <code>Sessions</code> folder, and leaves everything already there alone.
            </p>
          )}
          {own && output?.loreRoot && !inside && (
            <p className="text-xs text-muted-foreground">
              This is {campaign}'s own folder. {hostLabel ? 'The Output folder for all campaigns is' : 'Change… is for the Output folder all campaigns use,'}{' '}
              <code className="break-all">{hostLabel || output.loreRoot}</code>.
            </p>
          )}
          {output?.notes && output.notes.length > 0 && (
            <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-300">
              {output.notes.map((note, i) => (
                <li key={i}>• {note}</li>
              ))}
            </ul>
          )}
          {pending && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-xs">
              <p>
                Tomes will save to <code className="break-all">{pending.preview.target}</code>
                {pending.preview.action === 'use'
                  ? ", a folder already set up for Tusk's Lore."
                  : '. It adds a tusks-lore.json marker and a Sessions folder, and leaves everything already there alone.'}
              </p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" disabled={busy} onClick={confirmOutput}>
                  {pending.preview.action === 'use' ? 'Use this folder' : 'Set up this folder'}
                </Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPending(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </section>
        </div>

        {only !== 'output' && unread.length > 0 && (
          <div role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-xs">
            <p className="flex items-start gap-1.5 font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {unread.length === 1 ? "1 file couldn't be read" : `${unread.length} files couldn't be read`}. Your other
              files are being read as usual.
            </p>
            <ul className="mt-1.5 max-h-48 space-y-1 overflow-y-auto">
              {unread.map((f) => (
                <li key={f.relPath} className="break-words text-muted-foreground">
                  <strong className="text-foreground">{f.relPath}</strong>: {loreProblemText(f.problem)}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!inside && only !== 'output' && (
          <p className="text-xs text-muted-foreground">Input and Output can be the same folder, but don't have to be.</p>
        )}
        {input?.outputInsideInput && (
          <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300" role="status">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Your Output folder is inside your Input folder, so new chronicles will also be read as lore.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
