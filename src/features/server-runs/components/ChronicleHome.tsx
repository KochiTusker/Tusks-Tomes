import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { Button as DeskButton, Card as DeskCard, Rows } from '@/platform/desk'
import { DESK } from '@/platform/lib/look'
import type { ServerSide } from '@/features/pipeline'
import { emitChronicleLibraryChanged, listChronicles } from '@/features/library'
import { LS_CAMPAIGN, LS_SESSION } from '@/features/providers'
import { useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { safeGet } from '@/platform/lib/storage'
import type { JobSummary } from '@shared/contracts/jobs'
import { useServerRuns } from '../hooks/useServerRuns'
import { markLookedAt, markSeen, readRun, removeRun, startFollowUp, startRun, wasSeen } from '../lib/runsStore'
import { isOpen, runTitle, runToShow, standing } from '../lib/runWords'
import { OutOfReach } from './OutOfReach'
import { RunCard } from './RunCard'

/** Where a chronicle is started and followed: the runs the server has, over
 *  the page that starts one and shows a finished one. With server runs off and
 *  none left over, that page alone. */
export function ChronicleHome({
  page,
  show = null,
  onNext,
  onInFull,
  inView = true,
}: {
  page: (server: ServerSide) => ReactNode
  /** What was pressed on another page: a run, or null for the empty form. A
   *  new object each time. `goingOn` says there is something for this page
   *  already, a recording or what it holds itself, so its number stays. */
  show?: { id: string | null; goingOn?: boolean } | null
  /** The user is done with the finished chronicle on the page. */
  onNext?: () => void
  /** The run shown in full changed. */
  onInFull?: (run: JobSummary | undefined) => void
  /** Whether this page is the one on screen: it lives on behind the others. */
  inView?: boolean
}) {
  const { on, limitInSettings, jobs, followUps, reforges } = useServerRuns()
  /** What works from a finished chronicle. It is always in sight here. */
  const beside = [...followUps, ...reforges]
  /** What was asked for: a run in full, or the page under the runs with its form
   *  or its chronicle. Until then, a chronicle the page holds, else a run. */
  const [front, setFront] = useState<'run' | 'page' | null>(null)
  /** The run shown in full. It stays until it ends or another is picked: one
   *  that comes to need something must not take the place of a form being
   *  filled in. */
  const [picked, setPicked] = useState<string | null>(null)
  /** The finished run to open: asked for, or the one being watched. */
  const [wanted, setWanted] = useState<ServerSide['finished'] | null>(null)
  /** What the page below holds. */
  const [below, setBelow] = useState<{ id?: string; chronicle: boolean; name?: string }>({ chronicle: false })
  /** The form for the next one is there, whatever else there is to show. */
  const starting = front === 'page' && !wanted && !below.chronicle

  // What has been seen is kept outside React.
  const [, redraw] = useReducer((n: number) => n + 1, 0)

  const open = jobs.filter((j) => j.state !== 'done')
  const done = jobs.filter((j) => j.state === 'done')
  const shown = open.find((j) => j.id === picked) ?? runToShow(open)
  const shownId = shown?.id ?? null
  useEffect(() => setPicked(shownId), [shownId])
  const [, setSessionNumber] = useLocalStorage<number>(LS_SESSION, 1)
  /** The next session is a later one than any there is, not one of them again. */
  const numberNext = () => {
    // As saved, not as rendered: Home may have changed them in this same press.
    const campaign = safeGet(LS_CAMPAIGN, '')
    const number = safeGet(LS_SESSION, 1)
    const after = (n: number, sessions: { campaign: string; sessionNumber: number }[]) => {
      const taken = sessions.filter((s) => s.campaign.trim() === campaign.trim()).map((s) => s.sessionNumber)
      return taken.includes(n) ? Math.min(9999, Math.max(...taken) + 1) : n
    }
    const known = jobs.filter((j) => isOpen(j) || j.state === 'done')
    const first = after(number, known)
    if (first !== number) setSessionNumber(first)
    listChronicles().then(
      (saved) => {
        // What was typed or picked meanwhile is the user's own.
        if (safeGet(LS_CAMPAIGN, '') !== campaign || safeGet(LS_SESSION, 1) !== first) return
        const next = after(first, [...known, ...saved])
        if (next !== first) setSessionNumber(next)
      },
      // Without the library the runs alone have to do.
      () => {},
    )
  }
  const startNew = () => {
    showPage()
    numberNext()
  }
  useEffect(() => {
    if (!show) return
    if (beside.some((j) => j.id === show.id)) return
    if (show.id !== null) openRun(show.id)
    else if (show.goingOn) showPage()
    else startNew()
    // Only when something was pressed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show])
  // With the next session being added, or a chronicle being read, every run is
  // a line, or the page would open on the questions of the one before.
  const inFull = starting || (front !== 'run' && (wanted || below.chronicle)) ? undefined : shown
  useEffect(() => onInFull?.(inFull), [onInFull, inFull])
  // In Desk a run shown in full has the page to itself.
  const aside = DESK && !!inFull && below.chronicle
  useEffect(() => {
    if (inView && !aside && below.id) markLookedAt(below.id)
  }, [inView, aside, below.id])
  // The run on screen stays the one on screen when it finishes, and not
  // whichever other one has something to ask.
  const watched = useRef<string | undefined>(undefined)
  useEffect(() => {
    const over = done.find((j) => j.id === watched.current)
    watched.current = inFull?.id
    // Another tab may have opened it on this page already.
    if (over && !starting && over.id !== below.id) openDone({ id: over.id, askedFor: false, watched: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, inFull?.id])
  const others = [...open.filter((j) => j !== inFull), ...done.filter((j) => j.id !== below.id)]
  // An empty form over a run that is under way reads as "nothing here".
  const underWay = open.some(isOpen)
  useNews(jobs)

  const latest = !underWay && front !== 'page' && done[0] && !wasSeen(done[0].id) ? done[0].id : undefined
  const finished = wanted ?? (latest ? { id: latest, askedFor: false } : undefined)
  /** From here on the finished runs there are open only when asked for. */
  const seen = () => {
    markSeen(done.map((j) => j.id))
    setWanted(null)
    redraw()
  }

  function showRun(id: string) {
    setPicked(id)
    setFront('run')
  }
  function showPage() {
    setWanted(null)
    setFront('page')
  }
  /** One pressed, here or on another page. */
  function openRun(id: string) {
    if (done.some((j) => j.id === id)) openDone({ id, askedFor: true })
    else showRun(id)
  }
  function openDone(run: NonNullable<ServerSide['finished']>) {
    setWanted(run)
    setFront('page')
  }

  // With the switch off the next one runs in the page, so its form stays.
  const stepAside = on && underWay && !starting

  const listed = starting || (underWay && !inFull) ? 'Your other chronicles' : underWay ? 'Your chronicle' : 'Earlier chronicles'
  const canAdd = on && underWay && !starting && !below.chronicle

  const rows = [
    ...(aside ? [{ id: 'page', text: below.name, note: 'Open it again', onOpen: showPage }] : []),
    ...others.map((j) => ({ id: j.id, text: runTitle(j), note: standing(j), onOpen: () => openRun(j.id) })),
  ]
  const runsInDesk = (inFull || rows.length > 0) && (
    <div data-testid="running-now" data-in-hand={stepAside || undefined} className="desk-stack">
      {inFull && <RunCard key={inFull.id} job={inFull} />}
      {(rows.length > 0 || canAdd) && (
        <DeskCard title={rows.length > 0 ? (inFull ? 'Your other chronicles' : listed) : undefined}>
          {rows.length > 0 && <Rows rows={rows} />}
          {canAdd && <DeskButton onClick={startNew}>Add another session</DeskButton>}
        </DeskCard>
      )}
    </div>
  )

  const runsToday = (inFull || others.length > 0) && (
    <Card data-testid="running-now">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{listed}</CardTitle>
          {canAdd && (
            <Button variant="outline" size="sm" onClick={startNew}>
              New session
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {inFull && <RunCard key={inFull.id} job={inFull} />}
        {others.length > 0 && (
          <ul className="divide-y rounded-md border text-sm">
            {others.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span>
                  <span className="font-medium">{runTitle(j)}</span>{' '}
                  <span className="text-muted-foreground">{standing(j)}</span>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openRun(j.id)}
                >
                  Show
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )

  const runs = DESK ? runsInDesk : runsToday
  // A finished chronicle is what the page is about, so in Desk a mere list of
  // others stands under it.
  const under = starting || (DESK && below.chronicle && !inFull)

  return (
    <>
      <OutOfReach />
      {beside.filter((j) => j.state !== 'done').map((j) => <RunCard key={j.id} job={j} />)}
      {!under && runs}
      {/* Kept while a run is over it: an edit may be open in it. */}
      <div className={aside ? 'hidden' : 'contents'}>
      {page({
        start: on
          ? async (run) => {
              showRun((await startRun(run)).id)
            }
          : undefined,
        limitInSettings,
        working: open.some((j) => j.state === 'running'),
        stepAside,
        finished,
        read: readRun,
        startFollowUp: async (what) => {
          await startFollowUp(what)
        },
        followUps,
        forget: removeRun,
        onShowing: (id, chronicle, name) => {
          setBelow({ id, chronicle, name })
          if (id) seen()
        },
        onPassedOver: seen,
        onStartOver: (id) => {
          startNew()
          onNext?.()
          // Best effort: it is off this page either way, and stays in the list
          // if it could not be removed.
          if (id) void removeRun(id).catch(() => {})
        },
      })}
      </div>
      {under && runs}
    </>
  )
}

/** Say when a run this page was watching finishes, and let the library know. */
function useNews(jobs: JobSummary[]): void {
  const before = useRef(new Map<string, string>())
  useEffect(() => {
    const was = before.current
    before.current = new Map(jobs.map((j) => [j.id, j.state]))
    for (const j of jobs) {
      if (j.state !== 'done' || !was.has(j.id) || was.get(j.id) === 'done') continue
      emitChronicleLibraryChanged()
      toast.success(`${runTitle(j)}: the chronicle is finished.`)
    }
  }, [jobs])
}
