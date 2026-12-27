// What is known of a session's laughs, asked again while they are being
// looked for.

import { useEffect, useState } from 'react'
import type { LaughterAnswer } from '@shared/contracts/laughter'
import { getSessionLaughter } from '../lib/sessionsClient'

const ASK_AGAIN_MS = 5_000

/** `keepAsking`: also while nobody has looked yet, where something is about to
 *  start it (a finished transcription, or sending the transcript on). */
export function useLaughterAnswer(sessionId: string, keepAsking = true): LaughterAnswer | null {
  const [answer, setAnswer] = useState<LaughterAnswer | null>(null)
  useEffect(() => {
    let over = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function ask() {
      const next = await getSessionLaughter(sessionId).catch(() => null)
      if (over) return
      if (next) setAnswer(next)
      if (!next || next.state === 'looking' || (next.state === 'none' && keepAsking)) timer = setTimeout(() => void ask(), ASK_AGAIN_MS)
    }
    void ask()
    return () => {
      over = true
      clearTimeout(timer)
    }
  }, [sessionId, keepAsking])
  return answer
}
