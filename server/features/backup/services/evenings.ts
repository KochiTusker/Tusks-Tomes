// Which files belong to which session: its recording, both transcripts and its
// chronicle, whatever folder Tomes itself keeps them in. A backup folder of its
// own is laid out by it, and Contents.html follows it.
//
// A recording and a chronicle don't name each other, so they are put together by
// the words in them (shared/wrapped/recordings.ts).

import { createHash } from 'node:crypto'
import path from 'node:path'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import { transcriptToRead } from '../../../../shared/contracts/transcriptMarkers.js'
import { recordingFinder } from '../../../../shared/wrapped/recordings.js'
import { isOutputFolderName } from '../../../platform/campaignFolders.js'
import { LORE_SESSIONS_SUBDIR, LORE_TRANSCRIPTS_SUBDIR } from '../../../platform/loreRoot.js'
import { campaignOnDisk, sanitizeSegment, sessionOnDisk } from '../../../platform/validators.js'
import { transcriptFileName, type SavedChronicle } from '../../library/index.js'
import type { SessionManifest } from '../../transcription/index.js'
import { sameNameKey } from './files.js'
import { FULL_CHRONICLES_KEY, RECORDINGS, WORD_COPIES_KEY } from './layout.js'

export type Part = 'Recording' | 'Raw transcript' | 'Edited transcript' | 'Chronicle'

export interface EveningFile {
  key: string
  part: Part
  /** Its path in the folder of that part. */
  at: string
  /** What it is to a person; absent for one that only goes along, such as one
   *  track of many. */
  what?: string
}

export interface Recording {
  id: string
  day: string | null
  label: string
  files: EveningFile[]
  /** The key of its transcript as it was heard. */
  captions: string | null
}

export interface Evening {
  number: number
  /** The day it was played, where that is known, and the day it was saved. */
  day: string | null
  saved: string | null
  recordings: Recording[]
  files: EveningFile[]
}

export interface Evenings {
  campaigns: Array<{ name: string; folder: string; sessions: Evening[] }>
  /** Recordings no saved chronicle was written from. */
  others: Recording[]
}

/** How to look into the files, here or in the backup folder. */
export interface Reader {
  keys: string[]
  /** The text of a file; null when it can't be read now. */
  read: (key: string) => Promise<string | null>
}

const NAME_MAX = 40
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/

const dayIn = (iso: string | undefined): string | null => /^\d{4}-\d\d-\d\d/.exec(iso ?? '')?.[0] ?? null
const labelOf = ({ voiceChannelName: label }: Partial<SessionManifest>): string => (label && label !== 'Uploaded session' ? label : '')

/** The files of one kind, by the first part of their path below `key`. */
function byItem(keys: string[], key: string): Map<string, Array<{ key: string; rel: string }>> {
  const items = new Map<string, Array<{ key: string; rel: string }>>()
  for (const file of keys) {
    if (!file.startsWith(`${key}/`)) continue
    const [item, ...rest] = file.slice(key.length + 1).split('/')
    if (!rest.length) continue
    if (!items.has(item)) items.set(item, [])
    items.get(item)!.push({ key: file, rel: rest.join('/') })
  }
  return items
}

const manifestFrom = (text: string | null): Partial<SessionManifest> => {
  try {
    return (JSON.parse(text ?? '{}') as Partial<SessionManifest> | null) ?? {}
  } catch {
    return {}
  }
}

const HEARD = 'Transcript as it was heard'
const heard = (key: string): EveningFile => ({ key, part: 'Raw transcript', at: path.posix.basename(key), what: HEARD })

async function recordingsIn({ keys, read }: Reader): Promise<Recording[]> {
  const raw = [...(byItem(keys, LORE_TRANSCRIPTS_SUBDIR).get('Raw') ?? [])]
  const found: Recording[] = []
  for (const [id, own] of byItem(keys, RECORDINGS)) {
    const about = own.some((f) => f.rel === 'manifest.json') ? manifestFrom(await read(`${RECORDINGS}/${id}/manifest.json`)) : {}
    const copy = raw.findIndex((f) => f.rel.endsWith(`_${id}.sbv`))
    const words = copy < 0 ? own.find((f) => f.rel === 'session.sbv') : raw.splice(copy, 1)[0]
    const files = own.filter((f) => f !== words).map(({ key, rel }): EveningFile => ({ key, part: 'Recording', at: rel, ...(rel.startsWith('original/') ? { what: 'Recording as you uploaded it' } : {}) }))
    if (words) files.push(heard(words.key))
    found.push({ id, day: dayIn(about.recorded?.from) ?? dayIn(about.startedAt), label: labelOf(about), files, captions: words?.key ?? null })
  }
  // Of recordings that are gone.
  for (const f of raw) found.push({ id: '', day: dayIn(f.rel), label: '', files: [heard(f.key)], captions: f.key })
  return found
}

/** `Session-07-…` and `Session-07-… (2)…` alike. */
const withoutNumber = (name: string) => name.replace(/ \(\d+\)(?=\.[^.]+$)/, '')

const sessionLess = (name: string) => name.replace(/^Session-\d+-/, '')

/** The files of each folder. */
function byFolder(keys: readonly string[]): Map<string, string[]> {
  const folders = new Map<string, string[]>()
  for (const key of keys) {
    const dir = path.posix.dirname(key)
    if (!folders.has(dir)) folders.set(dir, [])
    folders.get(dir)!.push(key)
  }
  return folders
}

async function filesOf(c: SavedChronicle, there: ReadonlySet<string>, folders: ReadonlyMap<string, string[]>, read: Reader['read'], ofThatDay: readonly SavedChronicle[]): Promise<EveningFile[]> {
  // One kept apart lies in its campaign's own folder.
  const own = c.campaignId ? `Campaigns/${c.campaignId}/` : null
  const folder = campaignOnDisk(c.campaign)
  const files: EveningFile[] = []
  const add = (part: Part, what: string, key: string, at = path.posix.basename(key)) => {
    if (there.has(key) && !files.some((f) => f.key === key)) files.push({ key, part, what, at })
  }
  const below = (dirs: string[], isIt: (name: string) => boolean) => dirs.flatMap((dir) => folders.get(dir) ?? []).filter((key) => isIt(path.posix.basename(key)))
  const dirsOf = (kind: string, name: string) => [`${kind}/${name}`, ...(own ? [`${own}${kind}`] : [])]
  // Its own file first. One from an earlier version doesn't say which that is.
  if (c.savedFile?.startsWith('Sessions/')) add('Chronicle', 'Full chronicle', `${FULL_CHRONICLES_KEY}/${c.savedFile.slice('Sessions/'.length)}`)
  const ofThisSession = new RegExp(` - Session ${c.sessionNumber}(?: - .*| \\(\\d+\\))?\\.md$`)
  for (const key of below([`${FULL_CHRONICLES_KEY}/${folder}`], (name) => ofThisSession.test(name))) add('Chronicle', `Full chronicle: ${path.posix.basename(key)}`, key)
  for (const key of below([`${WORD_COPIES_KEY}/${c.id}`], () => true)) add('Chronicle', `${path.posix.basename(key, '.docx')}, as a Word document`, key)
  if (c.sessionNumber > 0) for (const key of below(dirsOf(LORE_SESSIONS_SUBDIR, folder), (name) => name.startsWith(`Session-${sessionOnDisk(c.sessionNumber)}-`))) add('Chronicle', `Word document you saved: ${path.posix.basename(key)}`, key)
  if (c.noteFile) for (const key of [c.noteFile, ...(own ? [own + c.noteFile] : [])]) add('Chronicle', 'Obsidian note', key, `Obsidian note - ${path.posix.basename(key)}`)
  const grounded = c.groundedTranscript?.trim()
  if (grounded) {
    const name = transcriptFileName(c)
    // A session that got another number since keeps the name its file has.
    const sameDay = below(dirsOf(LORE_TRANSCRIPTS_SUBDIR, folder || 'Unsorted'), (n) => sessionLess(withoutNumber(n)) === sessionLess(name))
    const holds = (text: string | null, of: SavedChronicle) => !!of.groundedTranscript?.trim() && !!text?.trimEnd().endsWith(transcriptToRead(of.groundedTranscript.trim()))
    const others = ofThatDay.filter((o) => o.id !== c.id)
    for (const key of sameDay) {
      const isNamed = withoutNumber(path.posix.basename(key)) === name
      const text = isNamed && !others.length ? null : await read(key)
      // Its words say more than its number, which another of that day may have now.
      if (holds(text, c) || (isNamed && !others.some((o) => holds(text, o)))) add('Edited transcript', 'Transcript with names corrected', key)
    }
  }
  return files
}

/** Let the app answer in between: years of evenings are a lot to compare. */
const pause = () => new Promise<void>((next) => setImmediate(next))

/** What was heard in each recording, by its captions, for the chronicles there
 *  were last time: most backups find neither changed. */
let lastHeard: { chronicles: string; by: Map<string, Map<string, number>> } | null = null

/** Answers how much of each chronicle some captions hold (0 to 1), by its id. */
async function listenerFor(chronicles: readonly SavedChronicle[]): Promise<(captions: string) => Promise<Map<string, number>>> {
  const wanted = chronicles.map((c) => ({ id: c.id, transcript: c.originalTranscript ?? c.groundedTranscript ?? '' })).filter((c) => c.transcript.trim())
  const all = createHash('sha256')
  for (const { id, transcript } of wanted) all.update(JSON.stringify([id, transcript.length])).update(transcript)
  const now = all.digest('hex')
  if (lastHeard?.chronicles !== now) lastHeard = { chronicles: now, by: new Map() }
  const { by } = lastHeard
  let finder: ReturnType<typeof recordingFinder> | null = null
  return async (captions) => {
    const key = createHash('sha256').update(captions).digest('hex')
    const known = by.get(key)
    if (known) return known
    if (!finder) {
      finder = recordingFinder()
      for (const chronicle of wanted) {
        finder.add(chronicle)
        await pause()
      }
    }
    const heard = new Map(finder.heardIn(captions).map(({ id, share }) => [id, share]))
    by.set(key, heard)
    await pause()
    return heard
  }
}

/** Every session there is a chronicle of, with its files, and the recordings
 *  that have none. */
export async function eveningsIn(reader: Reader, saved: readonly SavedChronicle[]): Promise<Evenings> {
  // One from an early version, or edited by hand, may lack any of these. The
  // newest first: it says what the session is called now.
  const chronicles = saved
    .map((c) => ({ ...c, campaign: c.campaign ?? '', sessionNumber: Math.max(0, Number(c.sessionNumber) || 0), createdAt: c.createdAt ?? '' }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
  const recordings = await recordingsIn(reader)

  const heardIn = await listenerFor(chronicles)
  const heardBy = new Map<Recording, Map<string, number>>()
  for (const recording of recordings) {
    const captions = recording.captions && (await reader.read(recording.captions))
    if (captions) heardBy.set(recording, await heardIn(captions))
  }

  const there = new Set(reader.keys)
  const folders = byFolder(reader.keys)
  const dayOf = (c: SavedChronicle) => `${campaignOnDisk(c.campaign)}/${sessionLess(transcriptFileName(c))}`
  const byDay = new Map<string, SavedChronicle[]>()
  for (const c of chronicles) byDay.set(dayOf(c), [...(byDay.get(dayOf(c)) ?? []), c])
  const campaigns = new Map<string, { name: string; id: string; sessions: Map<string, Evening> }>()
  const sessionOf = new Map<string, Evening>()
  for (const c of chronicles) {
    const key = c.campaignId ?? campaignKey(c.campaign)
    const campaign = campaigns.get(key) ?? { name: c.campaign.trim() || 'No campaign', id: c.campaignId ?? '', sessions: new Map<string, Evening>() }
    campaigns.set(key, campaign)
    // Two evenings nobody numbered are not one.
    const which = c.sessionNumber > 0 ? String(c.sessionNumber) : `id ${c.id}`
    const session = campaign.sessions.get(which) ?? { number: c.sessionNumber, day: null, saved: dayIn(c.createdAt), recordings: [], files: [] }
    campaign.sessions.set(which, session)
    sessionOf.set(c.id, session)
    session.day ??= dayIn(c.playedOn)
    for (const file of await filesOf(c, there, folders, reader.read, byDay.get(dayOf(c))!)) if (!session.files.some((f) => f.key === file.key)) session.files.push(file)
  }
  // Each recording lies with one session: the one whose words it holds most of,
  // and of two with the same words the newest.
  for (const [recording, ids] of heardBy) {
    let best: { session: Evening; share: number } | null = null
    for (const { id } of chronicles) if ((ids.get(id) ?? 0) > (best?.share ?? 0)) best = { session: sessionOf.get(id)!, share: ids.get(id)! }
    best?.session.recordings.push(recording)
  }
  const taken = new Set([...sessionOf.values()].flatMap((s) => s.recordings))
  for (const session of new Set(sessionOf.values())) {
    session.recordings.sort((a, b) => (a.day ?? '').localeCompare(b.day ?? '') || a.id.localeCompare(b.id))
    session.day ??= session.recordings.find((r) => r.day)?.day ?? null
  }

  const named = [...campaigns.values()].map((c) => ({ ...c, folder: folderFor(c.name) }))
  const alike = (folder: string) => named.filter((c) => sameNameKey(c.folder) === sameNameKey(folder)).length > 1
  return {
    campaigns: named
      .map(({ name, id, folder, sessions }) => ({
        name,
        folder: id && alike(folder) ? `${folder} (${id.slice(0, 8)})` : folder,
        sessions: [...sessions.values()].sort((a, b) => b.number - a.number || (b.saved ?? '').localeCompare(a.saved ?? '')),
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    others: recordings.filter((r) => !taken.has(r)).sort((a, b) => (b.day ?? '').localeCompare(a.day ?? '')),
  }
}

/** A campaign's folder, never one the backup keeps for something else. */
function folderFor(campaign: string): string {
  const name = campaignOnDisk(campaign).replace(/^\.+/, '')
  return !name || isOutputFolderName(name) ? sanitizeSegment(`Campaign ${name}`) : name
}

const recordingFolder = ({ id, day, label }: Recording): string =>
  `${day ?? 'Undated'} ${sanitizeSegment(Array.from(sanitizeSegment(label)).slice(0, NAME_MAX).join('')) || 'Recording'} (${UUID.test(id) ? id.slice(0, 8) : id})`

const sessionFolder = ({ number, day, saved }: Evening): string =>
  [number > 0 ? `Session ${sessionOnDisk(number)}` : 'Session without a number', day ?? saved].filter(Boolean).join(' - ')

/** A recording under its day and name: where one without a chronicle waits. */
const waitingPlaces = (r: Recording): Array<[string, string]> =>
  r.id && r.day ? r.files.filter((f) => f.key.startsWith(`${RECORDINGS}/`)).map((f) => [f.key, `${RECORDINGS}/${recordingFolder(r)}/${f.at}`]) : []

/** Where each file of a session goes: campaign, then session, then its part. */
export function bySession({ campaigns, others }: Evenings): Map<string, string> {
  const places = new Map(others.flatMap(waitingPlaces))
  for (const campaign of campaigns) {
    for (const session of campaign.sessions) {
      const home = `${campaign.folder}/${sessionFolder(session)}`
      for (const f of session.files) if (!places.has(f.key)) places.set(f.key, `${home}/${f.part}/${f.at}`)
      for (const r of session.recordings) {
        // Two recordings of one evening have files of the same name.
        const own = session.recordings.length > 1 && r.id ? `${recordingFolder(r)}/` : ''
        for (const f of r.files) places.set(f.key, `${home}/${f.part}/${own}${f.at}`)
      }
    }
  }
  return places
}

/** Where finished work lies in the folder itself nothing moves, and only a
 *  recording that is new there gets a name. */
export function recordingsByName({ campaigns, others }: Evenings, placeOf: (key: string) => string | undefined): Map<string, string> {
  const places = new Map<string, string>()
  for (const r of [...others, ...campaigns.flatMap((c) => c.sessions.flatMap((s) => s.recordings))]) {
    const files = r.files.filter((f) => f.key.startsWith(`${RECORDINGS}/`))
    const old = files.map((f) => ({ f, was: placeOf(f.key) })).find(({ f, was }) => was?.endsWith(`/${f.at}`))
    const folder = old && old.was!.slice(0, -old.f.at.length - 1)
    for (const [key, at] of folder ? files.map((f) => [f.key, `${folder}/${f.at}`] as const) : waitingPlaces(r)) places.set(key, at)
  }
  return places
}
