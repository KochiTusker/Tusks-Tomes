// What a recording will take to transcribe, shown before Start.
//
// How long it is, how much of it is speech once the silences are cut, what it
// will cost and how long it will take. The speech is measured on this
// computer, a few tracks at a time, and the figures fill in as it goes; Start
// never waits for them. With the cloud engine the cost is priced for the
// chosen model at each provider's live rate, minimums included, and Start
// stays blocked while the OpenRouter key cannot pay. The local engine costs
// nothing, and shows the slow-computer notice if that applies.

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { TRANSCRIPTION_ENGINE_CHANGED_EVENT } from '@/platform/lib/appEvents'
import type { SpeechEstimate, SpeechModel, TranscriptionEngineStatus } from '@shared/contracts/transcriptionEngine'
import { TESTED_CLOUD_MODELS } from '@shared/contracts/transcriptionEngine'
import { SlowLocalNotice } from './SlowLocalNotice'
import { formatSpan, formatUsd, getEngineStatus, getSpeechEstimate, modelCost } from '../lib/transcriptionEngineClient'

const ASK_AGAIN_MS = 2000
const TRIES = 3
const UNUSABLE = "Tomes can't use this model. Choose another in Settings before you start."

/** OpenRouter's list was read and the saved model is not on it. The built-in
 *  list, used when OpenRouter cannot be reached, says nothing either way. */
function unusable(s: TranscriptionEngineStatus): boolean {
  return !s.modelsFallback && s.models.length > 0 && !s.models.some((m) => m.id === s.config.cloudModel)
}

export function BeforeYouStart({
  sessionId,
  parts,
  onBlockedChange,
}: {
  sessionId: string
  /** Batches of audio saved so far: another one is measured too. */
  parts: number
  /** Told whether Start must wait: cloud chosen and the key cannot pay. */
  onBlockedChange: (blocked: string | null) => void
}) {
  const [status, setStatus] = useState<TranscriptionEngineStatus | null>(null)
  const [estimate, setEstimate] = useState<SpeechEstimate | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped when Settings changes the engine, so this re-reads it.
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const reread = () => setRevision((n) => n + 1)
    window.addEventListener(TRANSCRIPTION_ENGINE_CHANGED_EVENT, reread)
    return () => window.removeEventListener(TRANSCRIPTION_ENGINE_CHANGED_EVENT, reread)
  }, [])

  useEffect(() => {
    let alive = true
    // Until the engine is known, Start waits: a cloud run must not begin
    // before the key has been checked.
    onBlockedChange('Checking which transcription engine is chosen…')
    setStatus(null)
    getEngineStatus()
      .then((s) => {
        if (!alive) return
        setStatus(s)
        const cloudChosen = s.config.engine === 'openrouter'
        onBlockedChange(cloudChosen && s.key.state !== 'ok' ? s.key.message : cloudChosen && unusable(s) ? UNUSABLE : null)
      })
      .catch(() => {
        // Unknown engine (this view may be on another device, where the
        // setting is not readable): the server refuses a cloud run from
        // anywhere but the computer running Tomes, so Start can stay open.
        if (alive) onBlockedChange(null)
      })
    return () => {
      alive = false
    }
    // onBlockedChange is a setter from the parent; re-running on its identity
    // would ask again for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, revision])

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // One missed answer (a restart, a dropped connection) is not the end.
    let missed = 0
    const ask = () => {
      getSpeechEstimate(sessionId)
        .then((e) => {
          if (!alive) return
          missed = 0
          setEstimate(e)
          if (e.tracks < e.totalTracks) timer = setTimeout(ask, ASK_AGAIN_MS)
        })
        .catch((err: Error) => {
          if (!alive) return
          if (++missed < TRIES) {
            timer = setTimeout(ask, ASK_AGAIN_MS)
            return
          }
          // A part answer would read as still being worked on.
          setEstimate(null)
          setError(err.message)
        })
    }
    setEstimate(null)
    setError(null)
    ask()
    return () => {
      alive = false
      clearTimeout(timer)
    }
    // A change of engine changes the pace, so it is asked again.
  }, [sessionId, parts, revision])

  if (!status) return null
  const cloud = status.config.engine === 'openrouter'
  const model = status.models.find((m) => m.id === status.config.cloudModel)
  const measured = estimate !== null && estimate.tracks >= estimate.totalTracks

  return (
    <div className="max-w-xl space-y-2">
      {!cloud && <SlowLocalNotice cloudGpu={status.cloudGpu} />}
      <div className="space-y-1 rounded-md border border-sky-500/40 bg-sky-500/5 p-3 text-sm">
        <p className="font-medium">
          {cloud ? (
            <>
              Cloud transcription with {model?.name ?? status.config.cloudModel}
              {TESTED_CLOUD_MODELS.includes(status.config.cloudModel) ? '' : ' (not timing-tested)'}
            </>
          ) : (
            'Before you start'
          )}
        </p>
        {cloud && status.key.state !== 'ok' && <p className="text-destructive">{status.key.message}</p>}
        {cloud && unusable(status) && <p className="text-destructive">{UNUSABLE}</p>}
        {error && <p className="text-muted-foreground">Could not estimate: {error}</p>}
        {!estimate && !error && <Measuring>Reading the recording…</Measuring>}
        {estimate && (
          <>
            <p>
              Recording: <strong>{formatSpan(estimate.recordingMs)}</strong>, {estimate.players}{' '}
              {estimate.players === 1 ? 'player' : 'players'}.
            </p>
            {measured ? (
              <p>
                Speech with the silences cut: <strong>{formatSpan(estimate.sentMs)}</strong>, all players added
                together.
              </p>
            ) : (
              !error && (
                <Measuring>
                  Finding the speech: {estimate.tracks} of {estimate.totalTracks} tracks done. You can start without
                  waiting.
                </Measuring>
              )
            )}
            {cloud && !unusable(status) && <Cost estimate={estimate} model={model} fallback={status.modelsFallback} />}
            {!cloud && !status.cloudGpu && <p>Cost: free, it runs on this computer.</p>}
            <p className={estimate.pace ? undefined : 'text-muted-foreground'}>
              {estimate.pace ? (
                <>
                  Time to transcribe: <strong>{aboutSpan(estimate.allTrackMs / estimate.pace)}</strong>, going by the
                  last recording transcribed here.
                </>
              ) : (
                'No time estimate yet: Tomes can give one once it has transcribed a recording this way.'
              )}
            </p>
          </>
        )}
        {cloud && (
          <p className="text-xs text-muted-foreground">
            Only the speech leaves this computer, to OpenRouter, on providers that keep no data.
            {status.modelsFallback && ' Prices are the ones Tomes shipped with; OpenRouter could not be reached.'}
          </p>
        )}
      </div>
    </div>
  )
}

function aboutSpan(ms: number): string {
  return ms < 60_000 ? formatSpan(ms) : `about ${formatSpan(ms)}`
}

function Measuring({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-muted-foreground">
      <Loader2 className="h-3 w-3 shrink-0 animate-spin" /> <span>{children}</span>
    </p>
  )
}

/** While tracks are still being measured, a ceiling: what it would cost if
 *  the rest were speech from end to end. */
function Cost({
  estimate,
  model,
  fallback,
}: {
  estimate: SpeechEstimate
  model: SpeechModel | undefined
  /** OpenRouter could not be reached, so only the built-in prices are known. */
  fallback: boolean
}) {
  const measured = estimate.tracks >= estimate.totalTracks
  const rest = measured ? 0 : Math.max(0, estimate.allTrackMs - estimate.trackMs)
  const cost =
    model &&
    modelCost(
      {
        ...estimate,
        trackMs: estimate.trackMs + rest,
        sentMs: estimate.sentMs + rest,
        billedMsAtMinimum: Object.fromEntries(
          Object.entries(estimate.billedMsAtMinimum).map(([min, ms]) => [min, ms + rest]),
        ),
      },
      model,
    )
  if (!cost) {
    return (
      <p className="text-muted-foreground">
        {fallback
          ? 'OpenRouter could not be reached, so there is no price for this model.'
          : 'OpenRouter lists no per-second price for this model, so no cost.'}
      </p>
    )
  }
  if (!measured) {
    return (
      <p>
        Cost: about <strong>{formatUsd(cost.piecesLow)}</strong> or less at the cheapest provider. It comes down as
        the silences are found.
      </p>
    )
  }
  return (
    <>
      <p>
        Estimated cost: <strong>{formatUsd(cost.piecesLow)}</strong> (without cutting the silences,{' '}
        {formatUsd(cost.wholeLow)}).
      </p>
      {cost.piecesHigh > cost.piecesLow * 1.05 && (
        <p className="text-xs text-muted-foreground">
          Tomes asks for the cheapest provider. If it is unavailable, a dearer one can bring this up to{' '}
          {formatUsd(cost.piecesHigh)}.
        </p>
      )}
    </>
  )
}
