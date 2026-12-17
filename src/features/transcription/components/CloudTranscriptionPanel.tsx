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
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { InfoHint } from '@/platform/ui/info-hint'
import { Label } from '@/platform/ui/label'
import {
  TESTED_CLOUD_MODELS,
  type TranscriptionEngineConfig,
  type TranscriptionEngineStatus,
} from '@shared/contracts/transcriptionEngine'
import { getEngineStatus, saveEngineConfig } from '../lib/transcriptionEngineClient'
import { useWhisperPrereqs } from './WhisperPrereqs'

export function CloudTranscriptionPanel() {
  const [status, setStatus] = useState<TranscriptionEngineStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const { info } = useWhisperPrereqs()

  const refresh = useCallback(async (recheck = false) => {
    try {
      setStatus(await getEngineStatus(recheck))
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
    } catch (err) {
      toast.error(`Could not save: ${(err as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const gpu = info?.gpu
  // In the cloud the "local" engine is the GPU job, so this machine's own
  // lack of a card is no warning.
  const slowLocal = gpu && !status?.cloudGpu ? !gpu.detected || gpu.driverOk === false : false
  const cfg = status?.config
  const keyOk = status?.key.state === 'ok'
  const model = status?.models.find((m) => m.id === cfg?.cloudModel)
  const tested = cfg ? TESTED_CLOUD_MODELS.includes(cfg.cloudModel) : true
  const cheapest = model?.rates.find((r) => r.usdPerHour !== null)

  return (
    <Card>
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
        {gpu && slowLocal && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="font-medium">
              {gpu.detected
                ? `Your NVIDIA driver (${gpu.driver}) is too old for local Whisper's graphics-card build`
                : 'No NVIDIA graphics card was found on this computer'}
            </p>
            <p className="mt-1 text-muted-foreground">
              Local Whisper will run on your processor, and a session can take several hours.
              {gpu.detected ? ' Updating the driver (version 550 or newer) fixes that. ' : ' '}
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
                Silence is never sent. Each session shows its estimate before it starts.
              </span>
            </label>
          </div>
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
              {status.models.map((m) => {
                const rate = m.rates.find((r) => r.usdPerHour !== null)
                return (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {TESTED_CLOUD_MODELS.includes(m.id) ? ' (tested)' : ''}
                    {rate?.usdPerHour != null ? `, from $${rate.usdPerHour.toFixed(3)}/h` : ', price unclear'}
                  </option>
                )
              })}
            </select>
            {!tested && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-muted-foreground">
                This model has not been through Tomes&apos; timing test. It must return word timings to work, and
                lines may be placed less precisely than with Whisper large-v3.
              </p>
            )}
          </div>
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
      </CardContent>
    </Card>
  )
}
