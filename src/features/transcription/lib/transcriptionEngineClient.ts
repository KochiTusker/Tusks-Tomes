// Client for the transcription engine choice and the cloud cost estimate.

import { apiJson } from '@/platform/apiClient'
import {
  priceSession,
  type SpeechMeasure,
  type SpeechModel,
  type TranscriptionEngineConfig,
  type TranscriptionEngineStatus,
} from '../../../../shared/contracts/transcriptionEngine'

export function getEngineStatus(recheckKey = false): Promise<TranscriptionEngineStatus> {
  return apiJson<TranscriptionEngineStatus>(`/api/transcription-engine${recheckKey ? '?recheck=1' : ''}`, {
    errorMode: 'json',
  })
}

/** `details`: answer with the key check and prices too (the panel is
 *  already showing them). Choosing the cloud engine always does. */
export function saveEngineConfig(
  patch: Partial<TranscriptionEngineConfig>,
  details = false,
): Promise<TranscriptionEngineStatus> {
  return apiJson<TranscriptionEngineStatus>(`/api/transcription-engine${details ? '?details=1' : ''}`, {
    method: 'PUT',
    body: patch,
    errorMode: 'json',
  })
}

export function getSpeechMeasure(sessionId: string): Promise<SpeechMeasure> {
  return apiJson<SpeechMeasure>(`/api/sessions/${encodeURIComponent(sessionId)}/speech-measure`, { errorMode: 'json' })
}

/** One model's price range for a measured session: its cheapest and dearest
 *  priced provider, for whole tracks and for speech pieces. Null when no
 *  provider's price is plainly per second. */
export function modelCost(
  m: SpeechMeasure,
  model: SpeechModel,
): { piecesLow: number; piecesHigh: number; wholeLow: number; wholeHigh: number } | null {
  const priced = model.rates.map((r) => priceSession(m, r)).filter((p): p is NonNullable<typeof p> => p !== null)
  if (priced.length === 0) return null
  return {
    piecesLow: Math.min(...priced.map((p) => p.piecesUsd)),
    piecesHigh: Math.max(...priced.map((p) => p.piecesUsd)),
    wholeLow: Math.min(...priced.map((p) => p.wholeUsd)),
    wholeHigh: Math.max(...priced.map((p) => p.wholeUsd)),
  }
}

export function formatUsd(n: number): string {
  return n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`
}

export function formatHours(ms: number): string {
  return `${(ms / 3_600_000).toFixed(1)} h`
}
