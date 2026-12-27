// Home in the Desk look: the one thing to do next, what waits for the user,
// the latest sessions, and how things stand. The session itself is added and
// written on a page of its own, one press away. App.tsx owns where each goes.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Card, Columns, Rows, Status } from '@/platform/desk'
import { useKeptIn, type KeptIn } from '@/features/backup'
import { canBeRead, CHRONICLE_LIBRARY_EVENT, listChronicles, sessionDay, sessionName, type ChronicleSummary } from '@/features/library'
import { outputFolderLabel, useLoreDocuments, useNotesFolder, usePairedVault } from '@/features/lore'
import { useCurrentRun, useNoCloudKeys, usePausedRuns, type CurrentRun } from '@/features/pipeline'
import { formatDollars, getRunSpend, meteredDollars, subscribeRunSpend } from '@/features/providers'
import { goesByItself, isOpen, OutOfReach, removeRun, runTitle, runToShow, standing, useServerRuns, wasLookedAt } from '@/features/server-runs'
import { DICE_TAB, useDiceWaiting } from '@/features/session-rolls'
import type { UploadStage } from '@/features/transcription'
import { emitOpenSetupWizard } from '@/platform/lib/appEvents'
import type { SettingsGroup } from '@/platform/lib/settingsGroups'
import type { JobSummary } from '@shared/contracts/jobs'
import { changesText } from '@shared/contracts/notesChanges'
import { CHECKPOINT_SCHEMA_VERSION } from '@shared/engine/pipeline/runCheckpoint'

/** Sessions shown on Home; the rest are in the Library. */
const LATEST = 4

interface Props {
  run: CurrentRun
  /** The runs Tomes goes on with by itself, page open or not. */
  jobs: JobSummary[]
  /** The recording being added, if one is. */
  upload: UploadStage
  /** Audio transcription is on, so a recording can be added too. */
  transcribes: boolean
  /** The connection that runs, once known. */
  connection: string | null
  /** The page a session is added on, at its top or at the chronicle. */
  onAdd: () => void
  onChronicle: () => void
  onRun: (id: string) => void
  onSession: (chronicleId: string, tab?: string) => void
  /** Where the sessions that came over from Foundry are read. */
  onDice: () => void
  onLibrary: () => void
  onCampaign: () => void
  onSettings: (group: SettingsGroup) => void
}

export function DeskHome(p: Omit<Props, 'run' | 'jobs'>) {
  return <HomePage {...p} run={withServerRun(useCurrentRun())} jobs={useServerRuns().jobs} />
}

/** Moving on from a finished chronicle also takes its run off the list, as
 *  Start over does. */
function withServerRun(run: CurrentRun): CurrentRun {
  const { startNext, serverRunId } = run
  if (!startNext || !serverRunId) return run
  return {
    ...run,
    startNext: () => {
      startNext()
      // Best effort: the chronicle is in the library either way.
      void removeRun(serverRunId).catch(() => {})
    },
  }
}

/** A finished chronicle, in a line. */
const finished = (name: string, missing = false): string => (missing ? `${name} is written, but part of it is missing` : `${name} is ready to read`)

const LETS_LEAD: CurrentRun['stage'][] = ['empty', 'loaded', 'done']

/** The run of Tomes' own that Home leads with. One this page is writing, or
 *  has stopped in, comes first: nothing else carries that one on. */
const leading = (run: CurrentRun, jobs: JobSummary[]): JobSummary | undefined =>
  LETS_LEAD.includes(run.stage) ? runToShow(jobs.filter(isOpen)) : undefined

/** Stopped, with no other run of the same session since. */
const wasLeft = (job: JobSummary, jobs: JobSummary[]): boolean =>
  job.state === 'stopped' &&
  !jobs.some((j) => j.state !== 'stopped' && j.campaign.trim() === job.campaign.trim() && j.sessionNumber === job.sessionNumber)

/** The heading of the page behind Home, with the run it shows in full if any. */
export function SessionTitle({ run }: { run?: JobSummary }) {
  const { stage, campaign, sessionNumber } = useCurrentRun()
  if (run) return runTitle(run)
  return stage === 'empty' || stage === 'loaded' ? 'Add a session' : sessionName({ campaign, sessionNumber })
}

export function HomePage(p: Props) {
  const noAi = useNoCloudKeys() === true
  const sessions = useSessions()
  const kept = useKeptIn()
  return (
    <Columns
      main={
        <>
          <OutOfReach />
          <Next {...p} noAi={noAi} />
          <Waiting {...p} noAi={noAi} kept={sessions.length > 0 ? kept : null} />
          <Latest {...p} sessions={sessions} />
        </>
      }
      side={<Standing {...p} noAi={noAi} kept={kept} />}
    />
  )
}

/** The one main action: whatever the session in hand needs, or a new one. */
function Next({ run, jobs, upload, transcribes, noAi, onAdd, onChronicle, onRun, onSession, onSettings }: Props & { noAi: boolean }) {
  const lead = (title: string, text: ReactNode, buttons: ReactNode) => (
    <Card lead title={title}>
      <p>{text}</p>
      <div className="flex flex-wrap gap-3">{buttons}</div>
    </Card>
  )
  const go = (text: string, onClick: () => void) => (
    <Button go onClick={onClick}>
      {text}
    </Button>
  )
  const name = sessionName(run)
  // Work in hand comes first, but writing it still needs an AI.
  const andSetUp = (first: ReactNode) => (
    <>
      {first}
      {noAi && <Button onClick={emitOpenSetupWizard}>Set up Tusk&apos;s Tomes</Button>}
    </>
  )

  if (run.stage === 'writing')
    return lead(`${name} is being written`, 'Keep the tab it runs in open until it has finished.', go('See progress', onChronicle))
  if (run.stage === 'questions')
    return run.questions > 0
      ? lead(
          `Tomes has ${run.questions} question${run.questions === 1 ? '' : 's'} for you`,
          `About ${name}. Answer what you can and skip the rest.`,
          go('Answer', onChronicle),
        )
      : lead(`${name} is ready for its next step`, 'Tomes has no questions for you.', go('Carry on', onChronicle))
  if (run.stage === 'choosing') return lead(`What should Tomes write for ${name}?`, 'Choose, and it starts writing.', go('Choose', onChronicle))
  const { savedId } = run
  if (savedId)
    return lead(
      `${name} is written, but a later step stopped`,
      'The chronicle is finished and in your Library.',
      <>
        {go('See what happened', onChronicle)}
        <Button onClick={() => onSession(savedId)}>Read it</Button>
      </>,
    )
  if (run.stage === 'stopped')
    return lead(`${name} stopped before it finished`, 'See why, and how to carry on.', go('See what happened', onChronicle))

  const job = leading(run, jobs)
  if (job) {
    const { startNext } = run
    const show = (text: string) => (
      <>
        {go(text, () => onRun(job.id))}
        {(run.stage !== 'done' || startNext) && (
          <Button
            onClick={() => {
              startNext?.()
              onAdd()
            }}
          >
            Add another session
          </Button>
        )}
      </>
    )
    const title = runTitle(job)
    if (job.state === 'waiting-for-answers')
      return lead(`Tomes has ${job.questions} question${job.questions === 1 ? '' : 's'} for you`, `About ${title}. Answer what you can and skip the rest.`, show('Answer'))
    if (job.state === 'running')
      return lead(
        `${title} is being written`,
        <>
          {standing(job)}. You can close this page: it carries on while Tomes is open.
        </>,
        show('See progress'),
      )
    if (goesByItself(job)) return lead(`${title} is next in line`, `${standing(job)}.`, show('See progress'))
    return lead(`${title} is waiting to carry on`, `${standing(job)}. Nothing written so far is lost.`, show('Carry on'))
  }

  if (upload === 'transcribing')
    return lead('Your recording is being turned into text', 'It carries on if you close this tab.', go('See progress', onAdd))
  if (upload === 'stopped')
    return lead('Turning your recording into text stopped', 'Your recording is saved. See why, and try again.', go('See what happened', onAdd))
  if (upload === 'adding') return lead('You have started adding a recording', 'Pick up where you left off.', andSetUp(go('Carry on', onAdd)))
  if (run.stage === 'loaded') return lead(`${name} is ready to write`, 'Its transcript is loaded.', andSetUp(go('Carry on', onChronicle)))

  if (run.stage === 'done') {
    const { startNext } = run
    return lead(
      finished(name, run.missing),
      run.missing ? 'Read it to see where, and have that part written again.' : <Status tone="good">Finished</Status>,
      <>
        {go('Read it', onChronicle)}
        {startNext && (
          <Button
            onClick={() => {
              startNext()
              onAdd()
            }}
          >
            Add the next session
          </Button>
        )}
      </>,
    )
  }
  if (upload === 'ready') return lead('Your transcript is ready', 'Look over the names, then have it written up.', andSetUp(go('Carry on', onAdd)))
  if (noAi)
    return lead(
      'Connect an AI to start',
      'It does the writing. Tomes shows you what it will set before it changes anything.',
      <>
        {go("Set up Tusk's Tomes", emitOpenSetupWizard)}
        {transcribes ? (
          <Button onClick={onAdd}>Add a session</Button>
        ) : (
          <Button onClick={() => onSettings('ai')}>Add an API key yourself</Button>
        )}
      </>,
    )
  return lead('Played this week? Add the session', transcribes ? 'Add the recording, or a transcript if you have one.' : 'Paste its transcript, or load it from a file.', go('Add a session', onAdd))
}

/** One list for everything that waits; nothing at all when nothing does. */
function Waiting({ run, jobs, upload, noAi, kept, onAdd, onChronicle, onRun, onSession, onDice, onSettings }: Props & { noAi: boolean; kept: KeptIn | null }) {
  const dice = useDiceWaiting()
  const paused = usePausedRuns(run.stage)
  const { startNext } = run
  // A paused run is carried on from the page that starts one, so not while
  // another is under way there. A finished one that is saved makes way.
  const free = !noAi && (run.stage === 'empty' || run.stage === 'loaded' || run.stage === 'stopped' || startNext !== null)
  const first = leading(run, jobs)
  const unread = jobs.filter((j) => j.state === 'done' && j.id !== run.serverRunId && !wasLookedAt(j.id)).slice(0, 3)
  const rows = [
    ...jobs
      .filter((j) => isOpen(j) && !goesByItself(j) && j !== first)
      .map((j) => ({ id: j.id, text: `${runTitle(j)}. ${standing(j)}`, onOpen: () => onRun(j.id) })),
    // A stopped run is over unless it is wanted back, but it has not gone: say
    // so until it is removed, or the session is run again.
    ...jobs.filter((j) => wasLeft(j, jobs)).map((j) => ({ id: j.id, text: `${runTitle(j)} was stopped. Resume or remove it`, onOpen: () => onRun(j.id) })),
    // One that finished while something else was on the page.
    ...unread.map((j) => ({ id: j.id, text: j.toCheck ? `${runTitle(j)}. ${standing(j)}` : finished(runTitle(j)), onOpen: () => onRun(j.id) })),
    // What Home would lead with, were nothing under way.
    ...(first && run.stage === 'done' && !(run.serverRunId && wasLookedAt(run.serverRunId)) ? [{ id: 'finished', text: finished(sessionName(run), run.missing), onOpen: onChronicle }] : []),
    ...(first && run.stage === 'loaded' ? [{ id: 'loaded', text: `${sessionName(run)} is ready to write`, onOpen: onChronicle }] : []),
    ...(first && upload === 'stopped'
      ? [{ id: 'recording', text: 'Turning your recording into text stopped. See what happened', onOpen: onAdd }]
      : []),
    ...(first && upload === 'adding' ? [{ id: 'recording', text: 'You have started adding a recording. Carry on', onOpen: onAdd }] : []),
    ...((first || run.stage === 'done') && upload === 'ready'
      ? [{ id: 'transcript', text: 'A transcript is ready to be written up', onOpen: onAdd }]
      : []),
    ...(free ? paused : [])
      .filter((r) => run.stage !== 'stopped' || r.campaign !== run.campaign || r.sessionNumber !== run.sessionNumber)
      .map((r) => ({
        id: r.runId,
        text:
          r.schemaVersion === CHECKPOINT_SCHEMA_VERSION
            ? `${sessionName(r)} is paused. Carry on`
            : `${sessionName(r)} was paused in an older Tomes and can't be carried on. See what to do`,
        onOpen: () => {
          startNext?.()
          onChronicle()
        },
      })),
    ...(dice.arrived
      ? [{ id: 'foundry', text: `${dice.arrived} session${dice.arrived === 1 ? '' : 's'} came over from Foundry. Read the dice`, onOpen: onDice }]
      : []),
    ...dice.waiting.map(({ id, turns, chronicle }) => ({
      id,
      text: `${sessionName(chronicle)} has ${turns} dice turn${turns === 1 ? '' : 's'} only you can settle`,
      onOpen: () => onSession(chronicle.id, DICE_TAB),
    })),
    ...(kept?.ask ? [{ id: 'copy', text: kept.ask, onOpen: () => onSettings('storage') }] : []),
  ]
  if (rows.length === 0) return null
  return (
    <Card title="Waiting for you">
      <Rows rows={rows} />
      {dice.waiting.length > 0 && (
        <div>
          <button type="button" className="desk-link" onClick={() => dice.sendAway(dice.waiting.map((w) => w.id))}>
            Don&apos;t remind me about the dice
          </button>
        </div>
      )}
    </Card>
  )
}

type Sessions = readonly ChronicleSummary[] | 'unread'

/** The saved sessions, read again whenever the Library changes. */
function useSessions(): Sessions {
  const [sessions, setSessions] = useState<Sessions>([])
  useEffect(() => {
    let gone = false
    const read = () =>
      listChronicles().then(
        (all) => !gone && setSessions(all.filter(canBeRead)),
        () => !gone && setSessions('unread'),
      )
    void read()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, read)
    return () => {
      gone = true
      window.removeEventListener(CHRONICLE_LIBRARY_EVENT, read)
    }
  }, [])
  return sessions
}

function Latest({ sessions, onSession, onLibrary }: Props & { sessions: Sessions }) {
  if (sessions.length === 0) return null
  return (
    <Card title="Latest sessions">
      {sessions === 'unread' ? (
        <Status tone="warn">Your sessions couldn&apos;t be read just now</Status>
      ) : (
        <Rows
          rows={sessions.slice(0, LATEST).map((s) => ({
            id: s.id,
            text: (
              <>
                {sessionName(s)} <span className="desk-quiet">{sessionDay(s)}</span>
              </>
            ),
            onOpen: () => onSession(s.id),
          }))}
        />
      )}
      <Button onClick={onLibrary}>See all in Library</Button>
    </Card>
  )
}

/** The last part of a folder's path; the whole of it on hover. */
function Folder({ path }: { path: string }) {
  return <span title={path}>{path.split(/[\\/]/).filter(Boolean).pop() ?? path}</span>
}

function Standing({ run, jobs, upload, connection, noAi, kept, onAdd, onRun, onCampaign, onSettings }: Props & { noAi: boolean; kept: KeptIn | null }) {
  const lore = useLoreDocuments()
  const { news } = useNotesFolder()
  const [folder, setFolder] = useState<string | null>()
  const paired = usePairedVault().status?.paired
  useEffect(() => {
    let gone = false
    outputFolderLabel().then((f) => !gone && setFolder(f), () => {})
    return () => {
      gone = true
    }
  }, [])
  const last = useSyncExternalStore(subscribeRunSpend, lastRunCost)
  const first = leading(run, jobs)
  const spent = first ? (first.spentUsd > 0 ? formatDollars(first.spentUsd) : null) : last
  const settings = (group: SettingsGroup) => () => onSettings(group)
  return (
    <Card title="How things stand">
      <Rows
        rows={[
          ...jobs
            .filter((j) => goesByItself(j) && j !== first)
            .map((j) => ({ id: j.id, label: j.state === 'queued' ? 'Next in line' : 'Also under way', text: `${runTitle(j)}. ${standing(j)}`, onOpen: () => onRun(j.id) })),
          ...(first && upload === 'transcribing'
            ? [{ id: 'recording', label: 'Also under way', text: 'Your recording is being turned into text', onOpen: onAdd }]
            : []),
          { id: 'lore', label: 'Lore', text: news.gone ? <Status tone="warn">Can&apos;t find your notes folder</Status> : news.copied && news.changes && changesText(news.changes) ? <Status tone="warn">Your notes have changed since they were read</Status> : loreStands(lore), onOpen: onCampaign },
          ...(noAi || connection
            ? [{ id: 'ai', label: 'Written by', text: noAi ? <Status tone="warn">Nothing connected</Status> : connection, onOpen: settings('ai') }]
            : []),
          ...(spent
            ? [{ id: 'cost', label: first || run.stage === 'writing' ? 'This run so far' : 'Last run', text: spent, onOpen: settings('spending') }]
            : []),
          ...(paired ? [{ id: 'vault', label: "Tusk's Vault", text: <Status tone="good">Linked</Status>, onOpen: settings('addons') }] : []),
          ...(folder !== undefined
            ? [{ id: 'folder', label: 'Kept in', text: kept ? <Status tone={kept.tone}>{kept.text}</Status> : folder ? <Folder path={folder} /> : <Status tone="off">No folder chosen</Status>, onOpen: settings('storage') }]
            : []),
        ]}
      />
    </Card>
  )
}

function loreStands({ status, documents, problems }: ReturnType<typeof useLoreDocuments>) {
  if (status === 'idle' || status === 'loading') return 'Reading your lore…'
  if (status === 'error') return <Status tone="warn">Couldn&apos;t be read</Status>
  const count = `${documents.length} document${documents.length === 1 ? '' : 's'}`
  if (problems?.length) return <Status tone="warn">{`${count}, ${problems.length} couldn't be read`}</Status>
  return documents.length === 0 ? <Status tone="off">Choose your notes folder</Status> : <Status tone="good">{count}</Status>
}

/** Only money a run really cost: nothing for a subscription, a free tier or
 *  this computer. "About" where it is worked out from Google's token counts. */
function lastRunCost(): string | null {
  const run = getRunSpend()
  const dollars = meteredDollars(run)
  if (!run || dollars <= 0) return null
  return `${run.lines.some((l) => l.basis === 'computed') ? 'About ' : ''}${formatDollars(dollars)}`
}
