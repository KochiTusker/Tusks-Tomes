// The cloud engine's cost for this upload, shown before transcription starts.
//
// Only when the cloud engine is chosen. The speech in every track is measured
// on this computer first (a few seconds per hour of audio), and the session is
// priced for the chosen model at each provider's live rate, minimums
// included. Sending whole tracks is shown beside it, so the saving from never
// sending silence is visible rather than claimed. Start stays blocked while
// the OpenRouter key cannot pay.

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { SpeechMeasure, TranscriptionEngineStatus } from '@shared/contracts/transcriptionEngine'
import { TESTED_CLOUD_MODELS } from '@shared/contracts/transcriptionEngine'
import { formatHours, formatUsd, getEngineStatus, getSpeechMeasure, modelCost } from '../lib/transcriptionEngineClient'

export function CloudEstimate({
  sessionId,
  onBlockedChange,
}: {
  sessionId: string
  /** Told whether Start must wait: cloud chosen and the key cannot pay. */
  onBlockedChange: (blocked: string | null) => void
}) {
  const [status, setStatus] = useState<TranscriptionEngineStatus | null>(null)
  const [measure, setMeasure] = useState<SpeechMeasure | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    // Until the engine is known, Start waits: a cloud run must not begin
    // before its cost has been shown.
    onBlockedChange('Checking which transcription engine is chosen…')
    getEngineStatus()
      .then(async (s) => {
        if (!alive) return
        setStatus(s)
        if (s.config.engine !== 'openrouter') {
          onBlockedChange(null)
          return
        }
        onBlockedChange(s.key.state === 'ok' ? null : s.key.message)
        const m = await getSpeechMeasure(sessionId)
        if (alive) setMeasure(m)
      })
      .catch((err: Error) => {
        if (!alive) return
        // Unknown engine (this view may be on another device, where the
        // setting is not readable): the server refuses a cloud run from
        // anywhere but the computer running Tomes, so Start can stay open.
        setError(err.message)
        onBlockedChange(null)
      })
    return () => {
      alive = false
    }
    // onBlockedChange is a setter from the parent; re-running on its identity
    // would measure the session again for nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  if (!status || status.config.engine !== 'openrouter') return null
  const model = status.models.find((m) => m.id === status.config.cloudModel)
  const cost = measure && model ? modelCost(measure, model) : null

  return (
    <div className="space-y-1 rounded-md border border-sky-500/40 bg-sky-500/5 p-3 text-sm">
      <p className="font-medium">
        Cloud transcription with {model?.name ?? status.config.cloudModel}
        {TESTED_CLOUD_MODELS.includes(status.config.cloudModel) ? '' : ' (not timing-tested)'}
      </p>
      {status.key.state !== 'ok' && <p className="text-destructive">{status.key.message}</p>}
      {error && <p className="text-muted-foreground">Could not estimate: {error}</p>}
      {!measure && !error && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Measuring the speech in each track on this computer…
        </p>
      )}
      {measure && (
        <p className="text-muted-foreground">
          {formatHours(measure.sentMs)} of speech in {formatHours(measure.trackMs)} of track audio, in{' '}
          {measure.pieces.toLocaleString()} pieces. Only the speech is sent.
        </p>
      )}
      {cost && (
        <p>
          Estimated cost: <strong>{formatUsd(cost.piecesLow)}</strong>
          {cost.piecesHigh > cost.piecesLow * 1.05 ? <> to <strong>{formatUsd(cost.piecesHigh)}</strong></> : null},
          depending on which provider OpenRouter picks (sending whole tracks would be {formatUsd(cost.wholeLow)} to{' '}
          {formatUsd(cost.wholeHigh)}).
        </p>
      )}
      {measure && model && !cost && (
        <p className="text-muted-foreground">OpenRouter does not list a per-second price for this model, so no estimate.</p>
      )}
      {status.modelsFallback && (
        <p className="text-xs text-muted-foreground">Prices are the ones Tomes shipped with; OpenRouter could not be reached.</p>
      )}
    </div>
  )
}
