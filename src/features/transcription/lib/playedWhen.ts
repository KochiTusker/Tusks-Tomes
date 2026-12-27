// When the session on a recording was played, for its chronicle: in this
// computer's time zone, because the server's may be another.

import { dayOf, readPlayed, type Played } from '@shared/contracts/playedSession'
import type { SessionManifest } from './sessionsClient'

const two = (n: number) => String(n).padStart(2, '0')

export function playedWhen({ recorded, participants, processing }: Pick<SessionManifest, 'recorded' | 'participants' | 'processing'>): Played {
  const from = recorded && new Date(recorded.from)
  const audio = participants.flatMap((p) => p.utterances)
  // One recording is as long as its audio. Several have breaks between them
  // that nothing here knows, unless each says when it began.
  const isOne = new Set(audio.map((u) => u.startedAtMs)).size === 1
  const audioMs = audio.reduce((ms, u) => Math.max(ms, u.endedAtMs), 0)
  const ms = recorded?.to ? Date.parse(recorded.to) - Date.parse(recorded.from) : isOne ? audioMs : 0
  return readPlayed({
    playedOn: from && dayOf(from),
    playedFrom: from && `${two(from.getHours())}:${two(from.getMinutes())}`,
    playedMinutes: Math.round(ms / 60_000),
    recordedMinutes: ms ? undefined : Math.round(audioMs / 60_000),
    transcribedOn: processing.transcribedAt && dayOf(new Date(processing.transcribedAt)),
  })
}
