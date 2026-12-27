// Read an evening's dice again, for Reforge: the same file, names and
// transcript, with another AI. What the user settled stays, and no chronicle
// is touched.

import { getSpeakers } from '@/features/corrections'
import { getChronicle } from '@/features/library'
import { listSessions, sbvDownloadUrl, type SessionManifest } from '@/features/transcription'
import type { SessionRollsRecord, TableReading } from '@shared/contracts/sessionRolls'
import { readKeptRows } from '@shared/rolls/rollFile'
import type { TablePart } from '@shared/rolls/tableParts'
import { inTurn } from './changeEvening'
import { labelsIn, matchedNames, partsOf, recordOf, type Evening, type Matched } from './evening'
import { findTranscript, readCaptions } from './findTranscript'
import { readTable, startReading, type TableReader } from './readTable'
import { getEvening, getNames, saveEvening } from './sessionRollsClient'

/** Every evening of the chronicle, under one spending limit. They are saved
 *  together at the end, so a reading that stops half-way replaces nothing. */
export async function redoDice(args: {
  eveningIds: readonly string[]
  chronicleId: string
  reader: TableReader
  signal: AbortSignal
  onPart: (done: number, of: number) => void
}): Promise<void> {
  const chronicle = await getChronicle(args.chronicleId)
  const speakers = await getSpeakers().then((d) => d.speakers).catch(() => [])
  const recordings = (await listSessions().catch((): SessionManifest[] => [])).filter((s) => s.processing.transcribedAt)
  const matchedIn = async (e: Evening) => matchedNames(e.session.file.rolls, labelsIn(e.transcript), speakers, await getNames(chronicle))

  const plan: { evening: Evening; matched: Matched; parts: TablePart[]; before: SessionRollsRecord }[] = []
  for (const id of args.eveningIds) {
    const record = await getEvening(id)
    const file = readKeptRows(record.csv)
    const evening: Evening = {
      chronicle,
      fileName: record.fileName,
      session: { file, csv: record.csv, warnings: record.warnings, test: null },
      transcript: await findTranscript(file, chronicle.groundedTranscript ?? '', recordings, captionsOf),
    }
    const matched = await matchedIn(evening)
    const parts = partsOf(evening, matched.owners)
    if (parts.length) plan.push({ evening, matched, parts, before: record })
  }
  if (!plan.length) throw new Error('Too few numbers were read aloud to place these dice in the transcript, so there is nothing for an AI to read.')

  const all = plan.reduce((n, p) => n + p.parts.length, 0)
  const allowance = await startReading({ again: true })
  const readings: TableReading[] = []
  let asked = 0
  args.onPart(0, all)
  for (const { matched, parts, before } of plan) {
    const start = asked
    const reading = await readTable({
      parts, owners: matched.owners, dm: matched.dm, reader: args.reader, signal: args.signal, allowance,
      onPart: (done) => args.onPart(start + done, all),
    })
    if (shareRead(reading) < shareRead(before.reading)) {
      throw new Error(`This AI gave no usable answer for ${reading.unread} of ${parts.length} parts, which is less than the reading you have.`)
    }
    readings.push(reading)
    asked += parts.length
  }
  // A name may have been changed while the AI was reading.
  await inTurn(async () => {
    // Its campaign in Foundry may have been corrected since these rows came.
    for (const [i, { evening, before }] of plan.entries()) {
      await saveEvening({ ...recordOf(evening, readings[i], await matchedIn(evening)), foundryCampaign: before.foundryCampaign })
    }
  })
}

/** How much of what was asked got a usable answer. The number of parts itself
 *  differs with the transcript found, so it says nothing. */
const shareRead = ({ parts, unread }: TableReading) => (parts ? (parts - unread) / parts : 0)

export async function captionsOf(sessionId: string) {
  const res = await fetch(sbvDownloadUrl(sessionId))
  return res.ok ? readCaptions(await res.text()) : []
}
