// Sessions saved before Tomes kept the first transcript or the length, looked
// up in the captions of the recordings that are still here.

import { promises as fs } from 'node:fs'
import { RunRefused } from '../../server-runs/index.js'
import { fillInChronicle } from '../../library/index.js'
import { captionFiles } from '../../transcription/index.js'
import type { FoundRecordings } from '../../../../shared/contracts/campaignTally.js'
import { minutesInCaptions, withoutCueTimes } from '../../../../shared/contracts/captions.js'
import { readPlayed } from '../../../../shared/contracts/playedSession.js'
import { recordingFinder } from '../../../../shared/wrapped/recordings.js'
import { factsOf } from '../../../../shared/wrapped/tally.js'
import { breathe, inTurn, readFacts, readFound, sessionsOf, wholeLibrary } from './campaignSessions.js'

type Wanting = { id: string; copies: string[]; transcript: string; wantsWords: boolean }
async function wantingIn(campaign: string): Promise<Wanting[]> {
  return (await Promise.all(sessionsOf(await wholeLibrary(), campaign).map(async (s) => {
    // What the user answered about a line is known by its words, and what an AI
    // found by its place among them, so a session with either keeps the words
    // it has and gains only its length.
    const { removed, downs } = factsOf(s.copies, await readFacts(s.copies))
    const isRead = (await readFound(s.copies)).size > 0
    const wantsWords = s.words !== 'original' && !isRead && removed.length === 0 && !Object.keys(downs).some((id) => id.startsWith('heard:'))
    const wantsLength = !(s.playedMinutes ?? s.recordedMinutes)
    return s.transcript && (wantsWords || wantsLength) ? [{ id: s.copies[0], copies: s.copies, transcript: s.transcript, wantsWords }] : []
  }))).flat()
}

/** `isReading`: an AI is reading sessions, whose words must stay as they are
 *  until it is done, or it would be paid for twice. */
export async function findRecordings(campaign: string, isReading: () => boolean): Promise<FoundRecordings> {
  const free = () => {
    if (isReading()) throw new RunRefused(409, 'Tomes is reading your sessions just now. Try again when it is done.')
  }
  free()
  const wanting = await wantingIn(campaign)
  const finder = recordingFinder(wanting)
  const best = new Map<string, { file: string; share: number }>()
  for (const file of wanting.length ? await captionFiles() : []) {
    const captions = await fs.readFile(file, 'utf8').catch(() => '')
    for (const { id, share } of finder.heardIn(captions)) if (share > (best.get(id)?.share ?? 0)) best.set(id, { file, share })
    await breathe()
  }
  // The looking can take minutes, and nothing else waits for it. So what is
  // wanted is asked again before anything is filled in.
  return inTurn(async () => {
    free()
    for (const { id, copies, wantsWords } of await wantingIn(campaign)) {
      const recording = best.get(id)
      if (!recording) continue
      const captions = await fs.readFile(recording.file, 'utf8')
      const { recordedMinutes } = readPlayed({ recordedMinutes: minutesInCaptions(captions) })
      for (const copy of copies) await fillInChronicle(copy, { ...(wantsWords && { originalTranscript: withoutCueTimes(captions) }), ...(recordedMinutes && { recordedMinutes }) })
    }
    return { found: best.size, missing: wanting.length - best.size }
  })
}
