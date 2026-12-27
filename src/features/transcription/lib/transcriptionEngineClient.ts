// Client for the transcription engine choice and the estimate shown before Start.

import { apiJson } from '@shared/engine/platform/apiClient'
import {
  priceSession,
  type SpeechEstimate,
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

/** What is known about the session's speech so far; ask again while
 *  `tracks` is below `totalTracks`. */
export function getSpeechEstimate(sessionId: string): Promise<SpeechEstimate> {
  return apiJson<SpeechEstimate>(`/api/sessions/${encodeURIComponent(sessionId)}/speech-measure?wait=0`, {
    errorMode: 'json',
  })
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

/** A length of time as a person says it: "43 min", "7 h 31 min". */
export function formatSpan(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes} min`
  return minutes % 60 === 0 ? `${minutes / 60} h` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
