// How long transcribing will take, going by how fast it went here last time.
//
// Every finished run records its speed in its session (seconds of track audio
// per second of engine work). The next run on the same engine, and for the
// cloud the same model, is the only sound basis for a time: computers and
// providers differ too much for a built-in figure.

import { activeEngine } from '../whisper/invoke.js'
import { readEngineConfig } from '../whisper/engineConfig.js'
import { listSessions, type SessionManifest } from './sessionManifest.js'

/** Less audio than this says little about a whole session. */
const ENOUGH_AUDIO_MS = 10 * 60_000

/** The newest usable speed among `sessions` (newest first). Pure. */
export function paceFrom(sessions: SessionManifest[], engine: string, model: string | null): number | null {
  const runs = sessions
    .map((s) => s.processing.progress)
    .filter(
      (p) =>
        p?.runState === 'done' &&
        p.engine?.name === engine &&
        (model === null || p.engine.model === model) &&
        (p.timedAudioMs ?? p.processedAudioMs) >= ENOUGH_AUDIO_MS &&
        (p.throughput ?? 0) > 0,
    )
  runs.sort((a, b) => (b!.lastActivityAt ?? 0) - (a!.lastActivityAt ?? 0))
  return runs[0]?.throughput ?? null
}

/** The speed to expect from the engine the next run will use. */
export async function transcriptionPace(): Promise<number | null> {
  const engine = await activeEngine()
  const model = engine === 'openrouter' ? `${(await readEngineConfig()).cloudModel} (OpenRouter)` : null
  return paceFrom(await listSessions(), engine, model)
}
