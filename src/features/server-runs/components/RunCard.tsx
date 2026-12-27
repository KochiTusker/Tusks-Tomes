import { useEffect, useState, type ReactNode } from 'react'
import { Loader2, Pause, Play, Square, Trash2, type LucideIcon } from 'lucide-react'
import type { JobDetail, JobSummary } from '@shared/contracts/jobs'
import type { PhaseId } from '@shared/engine/pipeline/types'
import { RunInFull, RunUsed, stepsOf } from '@/features/pipeline'
import { Button as DeskButton, Card as DeskCard } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import { Button } from '@/platform/ui/button'
import { Card, CardContent } from '@/platform/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'
import { Progress } from '@/platform/ui/progress'
import { formatAgo } from '@/platform/lib/relativeTime'
import { formatDollars } from '@/features/providers'
import { pauseRun, readRun, removeRun, resumeRun, stopRun } from '../lib/runsStore'
import { partOf, runTitle, standing, stepName } from '../lib/runWords'
import { RunQuestions } from './RunQuestions'

/** One run in full: where it is, why it stopped if it did, and what can be
 *  done about it. */
export function RunCard({ job }: { job: JobSummary }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [asking, setAsking] = useState<'stop' | 'remove' | null>(null)
  const { detail, lastRead, unread } = useDetail(job)
  // What was refused was about the state the run was in then.
  useEffect(() => setProblem(null), [job.id, job.state])

  const act = async (what: Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await what
    } catch (err) {
      setProblem((err as Error).message)
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  const working = job.state === 'running'
  /** Something added to a finished chronicle, which needs no page of its own. */
  const isSmall = job.kind !== 'chronicle'
  const waitsItsTurn = job.state === 'queued' && !job.held
  const canResume = job.held || ['paused', 'interrupted', 'stopped'].includes(job.state)

  const buttons: { text: string; icon: LucideIcon; go?: boolean; onPress: () => void }[] = [
    ...(canResume ? [{ text: 'Resume', icon: Play, go: true, onPress: () => void act(resumeRun(job.id)) }] : []),
    ...(working ? [{ text: 'Pause', icon: Pause, onPress: () => void act(pauseRun(job.id)) }] : []),
    job.state === 'stopped'
      ? { text: 'Remove', icon: Trash2, onPress: () => setAsking('remove') }
      : { text: waitsItsTurn ? 'Stop waiting' : 'Stop', icon: Square, onPress: () => setAsking('stop') },
  ]
  const asksNow = job.state === 'waiting-for-answers' && !!detail
  const inDesk = buttons.map((b) => (
    <DeskButton key={b.text} go={b.go} onClick={b.onPress} disabled={busy}>
      {b.text}
    </DeskButton>
  ))
  const percent = working && job.total > 0 ? (job.done / job.total) * 100 : undefined
  const about = (
    <>
      <Explanation job={job} message={detail?.message ?? null} />
      <Facts job={job} />
      {unread && <p className="text-sm text-destructive">{unread}</p>}

      {asksNow && <RunQuestions id={job.id} run={detail.run} beside={DESK && inDesk} />}

      {problem && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
          {problem}
        </p>
      )}
    </>
  )
  const asks = (
    <>
      <Ask
        open={asking === 'stop'}
        title={isSmall ? 'Stop this?' : 'Stop this chronicle?'}
        text="The parts already finished are kept, and Resume carries on from them."
        yes="Stop"
        no="Keep it"
        busy={busy}
        onYes={() => void act(stopRun(job.id))}
        onNo={() => setAsking(null)}
      />
      <Ask
        open={asking === 'remove'}
        title={isSmall ? 'Remove this?' : 'Remove this chronicle?'}
        text={`It never finished, so its finished parts go with it and it can't be resumed. ${isSmall ? 'The chronicle itself stays in your library.' : 'Your recordings, transcript files and saved chronicles stay.'}`}
        yes="Remove"
        no="Keep it"
        busy={busy}
        onYes={() => void act(removeRun(job.id))}
        onNo={() => setAsking(null)}
      />
    </>
  )

  if (DESK && !isSmall) {
    return (
      <RunInFull
        name={runTitle(job)}
        now={standing(job)}
        going={working}
        percent={percent}
        steps={stepsOf({
          at: job.state === 'waiting-for-answers' ? 'answers' : lastRead?.run.status === 'done' ? 'saving' : (job.phase as PhaseId | null),
          outputs: lastRead?.run.outputSelection,
        })}
        used={<RunUsed run={lastRead?.spend ?? null} soFar />}
      >
        {about}
        {!asksNow && <div className="flex flex-wrap gap-3">{inDesk}</div>}
        {asks}
      </RunInFull>
    )
  }

  const plain = (
    <div className="space-y-3" data-follow-up={isSmall ? job.kind : undefined}>
      <div>
        <p className="text-sm text-muted-foreground">{runTitle(job)}</p>
        <p className="flex items-center gap-2 text-lg font-medium" role="status">
          {working && <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden />}
          {standing(job)}
        </p>
      </div>

      {percent !== undefined && <Progress value={percent} aria-label="This step" />}
      {about}
      <div className="flex flex-wrap gap-2">
        {DESK ? inDesk : buttons.map(({ text, icon: Icon, go, onPress }) => (
          <Button key={text} variant={go ? 'default' : 'outline'} onClick={onPress} disabled={busy}>
            <Icon className="mr-1 h-4 w-4" />
            {text}
          </Button>
        ))}
      </div>
      {asks}
    </div>
  )
  if (DESK) return <DeskCard>{plain}</DeskCard>
  if (!isSmall) return plain
  return (
    <Card>
      <CardContent className="pt-6">{plain}</CardContent>
    </Card>
  )
}

const READ_AGAIN_MS = 5_000

/** What the list leaves out: the questions, an error's own words, what it is to
 *  write and what it has used. What was last read stays while newer is
 *  fetched, so nothing half typed is lost. `detail` is of the state the run is
 *  in now; `lastRead` may be a step behind. */
function useDetail(job: JobSummary): { detail: JobDetail | null; lastRead: JobDetail | null; unread: string | null } {
  // Without these the user can't go on, so failing to read them is said.
  const needed = job.state === 'waiting-for-answers' || job.state === 'paused'
  const wanted = needed || (DESK && job.kind === 'chronicle')
  const [lastRead, setLastRead] = useState<JobDetail | null>(null)
  const [unread, setUnread] = useState<string | null>(null)
  useEffect(() => {
    if (!wanted) return
    let gone = false
    let again: ReturnType<typeof setTimeout> | undefined
    const read = () =>
      readRun(job.id).then(
        (d) => {
          if (gone) return
          setLastRead(d)
          setUnread(null)
        },
        (err: Error) => {
          if (gone) return
          setUnread(`This run could not be read: ${err.message}`)
          again = setTimeout(read, READ_AGAIN_MS)
        },
      )
    void read()
    return () => {
      gone = true
      clearTimeout(again)
    }
  }, [job.id, job.state, job.updatedAt, wanted])
  return {
    detail: needed && lastRead?.state === job.state ? lastRead : null,
    lastRead: wanted ? lastRead : null,
    unread: needed ? unread : null,
  }
}

/** Longer than this, an error is a report and not a sentence. */
const SHORT_MESSAGE = 400

function Explanation({ job, message }: { job: JobSummary; message: string | null }) {
  const say = (text: ReactNode) => <p className="text-sm text-muted-foreground">{text}</p>
  switch (job.state) {
    case 'running':
      return say(`You can close this page. ${job.kind === 'chronicle' ? 'The chronicle' : 'It'} carries on for as long as Tusk's Tomes is open.`)
    case 'queued':
      return say(
        job.held
          ? 'Nothing starts by itself after a restart. Press Resume to put it back in the queue.'
          : "You can close this page. It begins by itself, for as long as Tusk's Tomes is open.",
      )
    case 'waiting-for-answers':
      return say('Answer what you can and leave the rest blank. It waits for as long as you like and costs nothing.')
    case 'interrupted':
      return say(
        job.total > 0
          ? `Everything finished is kept. Resume carries on from ${partOf(job)} of this step: ${stepName(job)}.`
          : 'Everything finished is kept. Resume carries on.',
      )
    case 'stopped':
      return say('The finished parts are kept. Resume carries on from them.')
    case 'paused':
      if (job.reason === 'user') return say('The finished parts are kept, and it costs nothing until you press Resume.')
      return (
        <>
          {message &&
            (message.length <= SHORT_MESSAGE ? (
              <p className="whitespace-pre-wrap break-words text-sm">{message}</p>
            ) : (
              <>
                <p className="whitespace-pre-wrap break-words text-sm">{message.slice(0, SHORT_MESSAGE).trimEnd()}…</p>
                <details className="text-sm">
                  <summary className="cursor-pointer">The whole message</summary>
                  <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/50 p-3 text-xs">
                    {message}
                  </pre>
                </details>
              </>
            ))}
          {say(
            job.resetsAt
              ? `The finished parts are kept. Your allowance comes back ${new Date(job.resetsAt).toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' })}; press Resume then.`
              : 'The finished parts are kept. Put it right, then press Resume.',
          )}
        </>
      )
    case 'done':
      return null
  }
}

function Facts({ job }: { job: JobSummary }) {
  // One long answer can take many minutes with nothing new from the server;
  // the time still moves, or the run looks stuck.
  const [, tick] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])
  const facts: string[] = []
  if (job.startedAt) {
    const at = new Date(job.startedAt)
    const today = at.toDateString() === new Date().toDateString()
    const when = at.toLocaleString(undefined, {
      ...(today ? {} : { day: 'numeric', month: 'short' }),
      hour: '2-digit',
      minute: '2-digit',
    })
    facts.push(`Started ${when}, ${formatAgo(job.startedAt)}`)
  }
  if (job.limitUsd !== null) facts.push(`${formatDollars(job.spentUsd)} spent, pauses at ${formatDollars(job.limitUsd)}`)
  return facts.length > 0 ? <p className="text-xs text-muted-foreground">{facts.join(' · ')}</p> : null
}

function Ask({
  open,
  title,
  text,
  yes,
  no,
  busy,
  onYes,
  onNo,
}: {
  open: boolean
  title: string
  text: string
  yes: string
  no: string
  busy: boolean
  onYes: () => void
  onNo: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onNo()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onNo}>
            {no}
          </Button>
          <Button variant="destructive" onClick={onYes} disabled={busy}>
            {yes}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
