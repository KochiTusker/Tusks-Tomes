// One evening from the file to a saved record. Everything but readTable is
// plain code in shared/rolls, so changing a name afterwards costs nothing.

import type { ChronicleSummary } from '@/features/library'
import type { Speaker } from '@shared/contracts/speakers'
import type { RollNames, SessionRollsRecord, TableReading } from '@shared/contracts/sessionRolls'
import { lineUp } from '@shared/rolls/lineUp'
import { dmLabel, matchNames, ownersByName, speakersAtTable, type NameMatch, type TableSpeaker } from '@shared/rolls/names'
import { joinSessions, readKeptRows, type Roll, type RollSession } from '@shared/rolls/rollFile'
import type { TestKind } from '@shared/rolls/testStretches'
import { tableParts, type TablePart } from '@shared/rolls/tableParts'
import { diceTurns } from '@shared/rolls/turns'
import type { FoundTranscript } from './findTranscript'
import type { RollFileText } from './receivedClient'

/** A session from the file, and where the user has put it. */
export type FileSession = {
  key: string
  fileName: string
  session: RollSession
  chronicleId: string
  how: 'numbers' | 'date' | 'chosen' | null
  /** Left out as a test: marked in Foundry, by the look of it, or by the user. */
  test: TestKind | 'user' | null
  /** The copy that came over from Foundry by itself, if it did. */
  received?: RollFileText['received']
}

export type Evening = {
  chronicle: Pick<ChronicleSummary, 'id' | 'campaign' | 'campaignId'>
  fileName: string
  session: RollSession
  transcript: FoundTranscript
}

/** Sessions given to the same chronicle are one evening. */
export function byChronicle(sessions: readonly FileSession[]): { chronicleId: string; fileName: string; session: RollSession }[] {
  const groups = new Map<string, FileSession[]>()
  for (const s of sessions) if (s.chronicleId) groups.set(s.chronicleId, [...(groups.get(s.chronicleId) ?? []), s])
  return [...groups].map(([chronicleId, group]) => ({
    chronicleId,
    fileName: [...new Set(group.map((g) => g.fileName))].join(', '),
    session: joinSessions(group.map((g) => g.session)),
  }))
}

export type Matched = { speakers: TableSpeaker[]; matches: NameMatch[]; owners: Map<string, string>; dm: string | null }

export function matchedNames(rolls: readonly Roll[], labels: readonly string[], known: readonly Speaker[], names: RollNames): Matched {
  const speakers = speakersAtTable(labels.map((speaker) => ({ speaker })), known)
  const matches = matchNames(rolls, speakers, names)
  return { speakers, matches, owners: ownersByName(matches), dm: dmLabel(speakers, names.dm) }
}

export const labelsIn = (t: FoundTranscript): string[] => [...new Set(t.cues.flatMap((c) => (c.speaker ? [c.speaker] : [])))]

/** Nothing is asked when the dice could not be placed in the transcript: an
 *  answer about the wrong minute would only mislead. */
export function partsOf(e: Evening, owners: ReadonlyMap<string, string>): TablePart[] {
  const { transcript, session } = e
  if (!transcript.sure) return []
  return tableParts(transcript.cues, diceTurns(session.file.rolls, (who) => owners.get(who) ?? who), transcript.offset)
}

export function recordOf(e: Evening, reading: TableReading, { speakers, owners, dm }: Matched): Omit<SessionRollsRecord, 'version' | 'savedAt'> {
  const { file, csv, warnings } = e.session
  return {
    chronicleIds: [e.chronicle.id],
    campaign: e.chronicle.campaign,
    ...(e.chronicle.campaignId && { campaignId: e.chronicle.campaignId }),
    foundrySessions: file.sessionIds,
    startedAt: file.startedAt,
    ...(file.campaign && { foundryCampaign: file.campaign.id }),
    fileName: e.fileName,
    csv,
    warnings,
    speakers: speakers.map((s) => s.label),
    times: e.transcript.times,
    offset: e.transcript.offset,
    reading,
    result: lineUp({ file, heard: reading.turns, offset: e.transcript.offset, owners, dm }),
  }
}

/** The same reading with other names. No AI is asked. */
export function renamed(record: SessionRollsRecord, names: RollNames): SessionRollsRecord {
  const file = readKeptRows(record.csv)
  const { owners, dm } = matchedNames(file.rolls, record.speakers, [], names)
  return { ...record, result: lineUp({ file, heard: record.reading.turns, offset: record.offset, owners, dm }) }
}
