import type { ReactNode } from 'react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { openPageSection } from '@/platform/components/PageSection'
import { useAddons } from '@/platform/contexts/AddonContext'
import { Card as DeskCard, Fold } from '@/platform/desk'
import type { ReadingPrice } from '@shared/wrapped/readingYes'
import { emitSwitchTab } from '@/platform/lib/appEvents'
import { DESK, placeName } from '@/platform/lib/look'
import { useTranscriptComing } from '@/platform/lib/transcriptComing'
import { useChronicleLength } from '@/features/library'
import { NotesFolderNotice } from '@/features/lore'
import { formatDollars, useActiveConnection } from '@/features/providers'
import { PersonaPicker, useNarrator } from '@/features/personas'
import type { RunSession } from '@/features/routing'
import { defaultRunLimit, type StepCost } from '@shared/engine/pipeline/runEstimate'
import type { Played } from '@shared/contracts/playedSession'
import type { OutputSelection } from '@shared/engine/pipeline/types'
import { SHORT_TRANSCRIPT_CHARS, fmtKbSize } from '../lib/refinementRun'
import { ActiveProviderBanner } from './ActiveProviderBanner'
import { CostEstimatorCard } from './CostEstimatorCard'
import { LengthNote } from './LengthNote'
import { OutputChoices } from './OutputChoices'
import { useWrappedReads } from './WrappedChoice'
import { PhaseRail, openRoutingSurface, writersNow } from './PhaseRail'
import { PlayedQuestion } from './PlayedQuestion'
import { RetryBanner, type RetryState } from './RetryBanner'
import { RunSpendCard } from './RunSpendCard'
import { WhoWritesIt } from './WhoPays'
import { StepCosts } from './StepCosts'
import { TranscriptInput } from './TranscriptInput'

type Props = {
  transcript: string
  onTranscript: (text: string) => void
  played?: Played
  onPlayed: (played: Played) => void
  lore: { documents: number; chars: number; reading: boolean }
  /** What the run would use, once that is known. */
  session: RunSession | null
  /** Begin waits until the page can say who writes it and who pays. */
  writersKnown: boolean
  estimate: { totalDollars: number; calibratedFrom: number; loreDollars?: number } | null
  /** Each step of the run about to start, once its models are known. */
  steps: StepCost[]
  retry: RetryState | null
  running: boolean
  onBegin: () => void
  /** With server runs on, what to write is chosen here. Null without them:
   *  the page asks after the questions. */
  server: {
    problem: string | null
    cannotBegin: boolean
    limitInSettings: number
    outputs: OutputSelection
    onOutputs: (outputs: OutputSelection) => void
    funnyMoments: string
    onFunnyMoments: (text: string) => void
    /** What reading it for Campaign Wrapped should cost, and what a yes to it is about. */
    wrapped?: { usd?: number; price: ReadingPrice }
  } | null
}

function openAddons() {
  emitSwitchTab('settings')
  openPageSection('addons')
}

/** Where a chronicle begins: the transcript, how it is to be written, and the
 *  button. In Desk what most sessions leave as it was is folded away, saying
 *  how it is set. */
export function StartForm(p: Props) {
  const { transcript, lore, session, estimate, running, server } = p
  const connection = useActiveConnection()
  const unconnected = connection.hasLoaded && connection.options.length === 0
  const costs = estimate && estimate.totalDollars > 0 ? estimate.totalDollars : null
  const wrapped = useWrappedReads(server?.wrapped?.price)
  const addons = useAddons()
  const coming = useTranscriptComing()
  const length = useChronicleLength(transcript)
  const noRecordings = !addons.loading && !addons.isLoaded('audio-addon')

  const input = (
    <>
      <TranscriptInput
        value={transcript}
        onChange={p.onTranscript}
        onRun={p.onBegin}
        disabled={running}
        hideRunButton
        rows={DESK ? 8 : undefined}
      />
      {transcript.trim() && <PlayedQuestion played={p.played} onChange={p.onPlayed} />}
    </>
  )
  const outputs = server && (
    <OutputChoices
      value={server.outputs}
      onChange={server.onOutputs}
      funnyMoments={server.funnyMoments}
      onFunnyMoments={server.onFunnyMoments}
      wrapped={server.wrapped ?? {}}
      chronicleWords={length.words}
    />
  )
  const rail = session && <PhaseRail session={session} onSelectPhase={() => openRoutingSurface()} />
  const noLore = lore.documents === 0 && !lore.reading
  const loreMissing = (
    <span className="text-amber-600">
      No lore yet — chronicles still work, but names come out right more often with your notes.
      Choose an Input folder {DESK ? 'on' : 'in'} the {placeName('folders')}.
    </span>
  )
  const beforeBegin = (
    <>
      {server && <LengthNote length={length} outputs={server.outputs} />}
      {coming && (
        <p role="status" className="rounded-md border border-border bg-card/40 p-2 text-sm">
          Preparing the transcript you chose. A long session can take a few minutes, and Begin waits for it.
        </p>
      )}
      {transcript.trim().length > 0 && transcript.trim().length < SHORT_TRANSCRIPT_CHARS && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
          <strong>That looks too short for a session.</strong> A real transcript runs to
          tens of thousands of characters; this one is{' '}
          {transcript.trim().length.toLocaleString()}. The run will still cost
          {costs ? ` about ${formatDollars(costs)}` : ' money'}
          , because your lore is sent regardless of how little transcript there is.
        </p>
      )}
      {costs && (estimate?.loreDollars ?? 0) >= 0.01 && (
        <p className="text-xs text-muted-foreground">
          Your notes ({lore.documents} document{lore.documents === 1 ? '' : 's'}) add about{' '}
          {formatDollars(estimate!.loreDollars!)} of the {formatDollars(costs)} this run should cost. That can be higher
          with an AI that charges for them in full with every part. A smaller Input folder costs less.
        </p>
      )}
      {server && (
        <p className="text-xs text-muted-foreground">
          Once it has begun you can close this page: it carries on for as long as Tusk&apos;s Tomes is open.
          {costs &&
            (server.limitInSettings > 0
              ? ` It pauses if it reaches your spending limit of ${formatDollars(server.limitInSettings)}.`
              : ` It pauses if it reaches ${formatDollars(defaultRunLimit(costs))}, about twice the estimate. You can set your own limit in Settings.`)}
        </p>
      )}
      <WhoWritesIt
        session={session}
        steps={p.steps}
        dollars={costs}
        readAfter={wrapped === 'reads' && !server?.outputs.skipWrapped ? server?.wrapped?.usd : 0}
        connection={connection}
      />
      {server?.problem && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
          {server.problem}
        </p>
      )}
    </>
  )
  const estimateNote = (
    <p className="text-xs text-muted-foreground">
      {estimate
        ? estimate.calibratedFrom > 0
          ? `Estimated for this transcript and routing, adjusted to what your last ${estimate.calibratedFrom} runs really cost. Claude Code and Codex stages are included in your subscription.`
          : 'Estimated for this transcript and routing. Claude Code and Codex stages are included in your subscription. After a few runs the estimate adjusts to what yours really cost.'
        : 'Load a transcript to see the estimated cost.'}
    </p>
  )
  const stepList = transcript.trim() && p.steps.length > 0 && <StepCosts steps={p.steps} />
  const beginButton = (
    <Button
      data-slot="primary-cta"
      onClick={p.onBegin}
      disabled={running || coming || !p.writersKnown || !connection.hasLoaded || !transcript.trim() || server?.cannotBegin}
      size="lg"
      className="font-display tracking-wider uppercase"
    >
      Begin the Chronicle
      {costs && (
        <span className="ml-2 font-sans text-xs font-normal normal-case opacity-90">
          ~{formatDollars(costs)}
        </span>
      )}
    </Button>
  )
  const planCosts = (!session || Object.values(session.phases).some((phase) => phase.cloudProvider === 'gemini')) && (
    <details className="rounded-md border border-border/70 bg-card/30 p-3">
      <summary className="cursor-pointer text-sm font-medium">
        Compare plan costs
        <span className="ml-2 text-xs font-normal text-muted-foreground">
          — what this transcript would cost on each Gemini plan.
        </span>
      </summary>
      <div className="reveal-on-open mt-3">
        <CostEstimatorCard transcript={transcript} kbChars={lore.chars} />
      </div>
    </details>
  )

  if (DESK) {
    return (
      <>
        {p.retry && <RetryBanner state={p.retry} />}
        <DeskCard title="Your transcript">
          <div className="w-full space-y-3">
            {input}
            {noRecordings && (
              <p className="text-xs text-muted-foreground">
                Have a recording? Switch on Audio Transcription in Settings, Add-ons.{' '}
                <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={openAddons}>
                  Open Add-ons
                </Button>
              </p>
            )}
          </div>
        </DeskCard>
        <DeskCard>
          <div className="w-full">
            {server && (
              <Fold title="What to write" now={outputsNow(server.outputs, wrapped)}>
                {outputs}
              </Fold>
            )}
            <NarratorFold />
            <Fold title="Who writes it" now={unconnected ? 'Nothing connected yet' : session ? writersNow(session) : connection.active?.label}>
              {!unconnected && <ActiveProviderBanner {...connection} />}
              {rail}
              {planCosts}
            </Fold>
          </div>
        </DeskCard>
        <DeskCard>
          <div className="desk-stack" id="chronicle-run-step">
            {/* Out here, since a fold would hide why the run fails. */}
            {unconnected && <ActiveProviderBanner {...connection} />}
            {lore.documents > 0 ? (
              <p className="text-xs text-muted-foreground">
                Names are checked against {documents(lore.documents)} of your lore.
              </p>
            ) : (
              lore.reading && <p className="text-xs">Reading your lore…</p>
            )}
            <div className="text-xs">
              <NotesFolderNotice noLore={noLore && loreMissing} />
            </div>
            {beforeBegin}
            {server && nothingTicked(server.outputs) && (
              <p className="text-xs">Tick at least one thing under What to write to begin.</p>
            )}
            <div>{beginButton}</div>
            {estimateNote}
            {stepList}
          </div>
        </DeskCard>
      </>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Chronicle a session</CardTitle>
        <CardDescription>
          {lore.documents > 0 ? (
            <>
              Grounding against {lore.documents} lore document{lore.documents === 1 ? '' : 's'} (
              {fmtKbSize(lore.chars)}).
            </>
          ) : (
            lore.reading && <>Reading your lore…</>
          )}
          <NotesFolderNotice noLore={noLore && loreMissing} />
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <ActiveProviderBanner {...connection} />
        {p.retry && <RetryBanner state={p.retry} />}

        {/* Chronicle genuinely is a sequence — you cannot pick a voice for
            a transcript you have not loaded — so ordinals carry real
            information here (and only here). */}
        <Step n="01" title="Your transcript">{input}</Step>
        <Step n="02" title="How it should read"><PersonaPicker /></Step>
        {server && <Step n="03" title="What to write">{outputs}</Step>}
        <Step n={server ? '04' : '03'} title="Run" id="chronicle-run-step">
          {rail}
          {beforeBegin}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            {estimateNote}
            {beginButton}
          </div>
          {stepList}
        </Step>

        <RunSpendCard />
        {planCosts}
      </CardContent>
    </Card>
  )
}

function Step({ n, title, id, children }: { n: string; title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} className={id ? 'scroll-mt-4 space-y-2' : 'space-y-2'}>
      <h3 className="flex items-baseline gap-2 font-display text-xs uppercase tracking-wider text-muted-foreground">
        <span className="text-ember">{n}</span> {title}
      </h3>
      {children}
    </section>
  )
}

function NarratorFold() {
  const { selected } = useNarrator()
  return (
    <Fold title="How it should read" now={selected?.name ?? 'Bard'}>
      <PersonaPicker />
    </Fold>
  )
}

const documents = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`

const nothingTicked = (o: OutputSelection) => !o.chronicle && !o.extras

/** What is ticked, in a few words. */
export function outputsNow(o: OutputSelection, wrapped: 'reads' | 'asksFirst' | null = null): string {
  const ticked = [
    o.chronicle && 'chronicle',
    o.extras && 'quotes and moments',
    o.condensed && o.condensePercentage > 0 && 'condensed version',
    o.quickRecap && 'quick recap',
    wrapped === 'asksFirst' ? 'Campaign Wrapped has a question first' : wrapped === 'reads' && (o.skipWrapped ? 'not read for Campaign Wrapped' : 'read for Campaign Wrapped'),
  ].filter((x) => typeof x === 'string')
  if (!o.chronicle && !o.extras && !o.condensed && !o.quickRecap) return 'Nothing yet'
  const text = ticked.join(', ')
  return text[0].toUpperCase() + text.slice(1)
}
