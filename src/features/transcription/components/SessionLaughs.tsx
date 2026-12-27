// Where the table laughed, under an open transcript in the Sessions list.
// Shown only when "Listen for laughter" has found something to say, so the
// list looks the same to everyone who has not turned it on.

import type { TableLaugh } from '@shared/contracts/laughter'
import type { SessionManifest } from '@/features/transcription/lib/sessionsClient'
import { useLaughterAnswer } from '../hooks/useLaughterAnswer'

function clock(ms: number): string {
  const s = Math.floor(ms / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

export function SessionLaughs({ manifest }: { manifest: SessionManifest }) {
  const answer = useLaughterAnswer(manifest.sessionId)

  if (answer?.state === 'looking') {
    return <p className="mt-3 text-xs text-muted-foreground">Listening for laughter…</p>
  }
  if (!answer?.report) return null

  const { tableLaughs, oneTrack } = answer.report
  const nameOf = (userId: string) =>
    manifest.participants.find((p) => p.discordUserId === userId)?.discordDisplayName ?? 'Someone'
  const who = (laugh: TableLaugh) => (oneTrack ? 'the table' : laugh.userIds.map(nameOf).join(', '))

  if (tableLaughs.length === 0) {
    return <p className="mt-3 text-xs text-muted-foreground">No shared laughs were found in this recording.</p>
  }
  return (
    <details className="mt-3 text-xs">
      <summary className="cursor-pointer">
        The table laughed {tableLaughs.length === 1 ? 'once' : `${tableLaughs.length} times`} (experimental)
      </summary>
      <p className="mt-2 text-muted-foreground">
        A computer&apos;s best guess, from the sound alone. Some will be wrong, and quiet laughs are missed.
      </p>
      <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto">
        {tableLaughs.map((laugh) => (
          <li key={laugh.startMs}>
            <span className="font-mono">{clock(laugh.startMs)}</span> {who(laugh)}
          </li>
        ))}
      </ul>
    </details>
  )
}
