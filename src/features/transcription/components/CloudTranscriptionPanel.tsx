// Settings → Transcription engine: local Whisper, or OpenRouter in the cloud.
//
// The panel exists for one person above all: someone whose computer has no
// NVIDIA card (or one whose driver is too old for CUDA 12), for whom local
// Whisper runs on the processor and a session takes hours. It says so, offers
// the cloud engine, and before that engine can be chosen it shows what it
// costs and whether the saved OpenRouter key can pay for it. Local stays the
// default and nothing switches by itself.

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { emitTranscriptionEngineChanged } from '@/platform/lib/appEvents'
import { DESK } from '@/platform/lib/look'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { InfoHint } from '@/platform/ui/info-hint'
import { Label } from '@/platform/ui/label'
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  SPEECH_MODEL_CAUTIONS,
  TESTED_CLOUD_MODELS,
  hourlyFrom,
  rankSpeechModels,
  type TranscriptionEngineConfig,
  type TranscriptionEngineStatus,
} from '@shared/contracts/transcriptionEngine'
import { getEngineStatus, saveEngineConfig } from '../lib/transcriptionEngineClient'
import { useSlowLocalTranscription } from '../lib/useSlowLocal'
import { ENGINE_CARD_ID } from './SlowLocalNotice'

export function CloudTranscriptionPanel() {
  const [status, setStatus] = useState<TranscriptionEngineStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [showAll, setShowAll] = useState(false)

  const refresh = useCallback(async (recheck = false) => {
    try {
      setStatus(await getEngineStatus(recheck))
      if (recheck) emitTranscriptionEngineChanged()
    } catch {
      /* informational: a failed read leaves the last answer showing */
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function save(patch: Partial<TranscriptionEngineConfig>) {
    setBusy(true)
    try {
      setStatus(await saveEngineConfig(patch, status !== null && status.key.state !== 'unchecked'))
      emitTranscriptionEngineChanged()
    } catch (err) {
      toast.error(`Could not save: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const slow = useSlowLocalTranscription(status?.cloudGpu === true)
  const cfg = status?.config
  const keyOk = status?.key.state === 'ok'
  const model = status?.models.find((m) => m.id === cfg?.cloudModel)
  const tested = cfg ? TESTED_CLOUD_MODELS.includes(cfg.cloudModel) : true
  const cheapest = model?.rates.find((r) => r.usdPerHour !== null)
  const { all, picks } = rankSpeechModels(status?.models ?? [], cfg?.cloudModel ?? '')
  const listed = showAll ? all : picks
  const standardRate = hourlyFrom(status?.models.find((m) => m.id === DEFAULT_TRANSCRIPTION_ENGINE.cloudModel))
  // A saved model that is no longer on the list must still show as the choice:
  // a select without it would display another model while running this one.
  const unlisted = cfg && status?.models.length && !model ? cfg.cloudModel : null

  return (
    <Card id={ENGINE_CARD_ID}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Transcription engine
          <InfoHint label="About the transcription engines">
            Local Whisper runs on your own graphics card and sends nothing anywhere. The cloud engine sends the
            speech in each player&apos;s track, and only the speech, to OpenRouter, on providers that keep no
            data. It is for computers without a fast NVIDIA card.
          </InfoHint>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {slow && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="font-medium">
              {slow.reason === 'old-driver'
                ? `Your NVIDIA driver (${slow.driver}) is too old for local Whisper's graphics-card build`
                : 'No NVIDIA graphics card was found on this computer'}
            </p>
            <p className="mt-1 text-muted-foreground">
              Local Whisper will run on your processor, and a session can take several hours.
              {slow.reason === 'old-driver' ? ' Updating the driver (version 525 or newer) fixes that. ' : ' '}
              The cloud engine below usually finishes a session in minutes, for well under a dollar.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label>Engine</Label>
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="tx-engine"
                className="mt-1"
                checked={cfg?.engine !== 'openrouter'}
                disabled={busy || !cfg}
                onChange={() => void save({ engine: 'local' })}
              />
              {status?.cloudGpu ? (
                <span>
                  <strong>Cloud GPU</strong> (default). Whisper large-v3 on a graphics card in your own
                  cloud project. If that machine is taken away, transcription pauses and carries on.
                </span>
              ) : (
                <span>
                  <strong>Local Whisper</strong> (default). Nothing leaves this computer.
                </span>
              )}
            </label>
            <label className="flex items-start gap-2">
              <input
                type="radio"
                name="tx-engine"
                className="mt-1"
                checked={cfg?.engine === 'openrouter'}
                disabled={busy || !cfg || !keyOk}
                onChange={() => void save({ engine: 'openrouter' })}
              />
              <span>
                <strong>OpenRouter cloud</strong>
                {cheapest?.usdPerHour != null && <> (from ${cheapest.usdPerHour.toFixed(3)} per hour of speech)</>}.
                The speech in your recording leaves this computer: it goes to OpenRouter, on providers that keep no
                data. Silence is never sent, and each session shows its estimate before it starts.
              </span>
            </label>
          </div>
          {!keyOk && cfg?.engine !== 'openrouter' && (
            <p className="text-muted-foreground">
              To choose the cloud engine, add an OpenRouter key in Settings → AI and models, then press the key check button
              below.
            </p>
          )}
        </div>

        <div
          className={`rounded-md border p-3 ${keyOk ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-muted/30'}`}
        >
          <p className="font-medium">
            OpenRouter key:{' '}
            {!status ? 'checking…' : keyOk ? 'ready' : status.key.state === 'unchecked' ? 'not checked' : 'not ready'}
          </p>
          {status && <p className="mt-1 text-muted-foreground">{status.key.message}</p>}
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => void refresh(true)} disabled={busy}>
            {status?.key.state === 'unchecked' ? 'Check key and prices' : 'Check again'}
          </Button>
        </div>

        {cfg?.engine === 'openrouter' && status && (
          <div className="space-y-2">
            <Label htmlFor="tx-cloud-model">Cloud model</Label>
            <select
              id="tx-cloud-model"
              className="w-full rounded-md border bg-background p-2"
              value={cfg.cloudModel}
              disabled={busy}
              onChange={(e) => void save({ cloudModel: e.target.value })}
            >
              {unlisted && <option value={unlisted}>{unlisted} (your saved choice)</option>}
              {listed.map((m) => {
                const rate = m.rates.find((r) => r.usdPerHour !== null)
                return (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {TESTED_CLOUD_MODELS.includes(m.id) ? ' (tested)' : ''}
                    {rate?.usdPerHour != null ? `, from $${rate.usdPerHour.toFixed(3)}/h` : ', price unclear'}
                    {rate?.usdPerHour != null && Number.isFinite(standardRate) && rate.usdPerHour < standardRate ? ', cheaper' : ''}
                    {m.id in SPEECH_MODEL_CAUTIONS ? ', not recommended' : ''}
                  </option>
                )
              })}
            </select>
            {all.length > picks.length && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                <span>Show all {all.length} models that work</span>
              </label>
            )}
            {unlisted && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2">
                {status.modelsFallback
                  ? `OpenRouter's model list could not be read, so ${unlisted} could not be checked.`
                  : `Tomes can't use ${unlisted}: it can't count on a provider that keeps no audio to time each word. Choose another model.`}
              </p>
            )}
            {!tested && !unlisted && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-muted-foreground">
                {SPEECH_MODEL_CAUTIONS[cfg.cloudModel] ? `${SPEECH_MODEL_CAUTIONS[cfg.cloudModel]} ` : ''}
                This model has not been through Tomes&apos; timing test. It may be less accurate than Whisper large-v3,
                or place lines less precisely.
              </p>
            )}
            <Label htmlFor="tx-cloud-language">Language spoken</Label>
            <select
              id="tx-cloud-language"
              className="w-full rounded-md border bg-background p-2"
              value={cfg.cloudLanguage}
              disabled={busy}
              onChange={(e) => void save({ cloudLanguage: e.target.value === 'auto' ? 'auto' : 'en' })}
            >
              <option value="en">English</option>
              <option value="auto">Work out the language</option>
            </select>
            <p className="text-muted-foreground">
              Choose Work out the language if your table doesn&apos;t play in English. A short line can then be taken
              for the wrong language.
            </p>
          </div>
        )}

        {cfg?.engine !== 'openrouter' && !status?.cloudGpu && (
          <>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={cfg?.fastMode === true}
                disabled={busy || !cfg}
                onChange={(e) => void save({ fastMode: e.target.checked })}
              />
              <span>
                Fast mode. Local Whisper reads several stretches of speech at once, about twice as fast on an NVIDIA
                card. It needs about 3.6 GB more graphics memory, may word a few short interjections differently, and
                goes back to the usual way for a track that does not fit.
              </span>
            </label>
          </>
        )}

        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={cfg?.cutSilence === true}
            disabled={busy || !cfg}
            onChange={(e) => void save({ cutSilence: e.target.checked })}
          />
          <span>
            Cut silence before local Whisper too (experimental). The cloud engine always does; this makes local runs
            take the same pieces.
          </span>
        </label>

        {/* An add-on of its own in the Desk look: LaughterAddOn. */}
        {!DESK && <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            checked={cfg?.laughter === true}
            disabled={busy || !cfg}
            onChange={(e) => void save({ laughter: e.target.checked })}
          />
          <span>
            Listen for laughter (experimental). Finds where people laughed together in a recording with one track per
            person, and Extras takes a second look there. It never replaces a pick. Turning it on downloads a 7 MB
            sound model; your recording stays on this computer. Allow half an hour or more for a long evening with six
            people, and make your chronicle once the transcript no longer says it is listening.
          </span>
        </label>}
      </CardContent>
    </Card>
  )
}
