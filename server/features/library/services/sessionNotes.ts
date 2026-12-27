// The note kept beside every saved session: the finished session as one
// Markdown file for Obsidian, in the Output folder's "Obsidian notes"
// (shared/engine/pipeline/sessionNote.ts makes its text). It is written again
// whenever the session changes, by whichever of the page or the server changed
// it. A note the user has edited is never written over, and one they moved or
// deleted stays away until the session says something new. A session filed under
// another number or campaign takes its note along.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { findCampaign } from '../../../platform/campaigns.js'
import { foldersOf } from '../../../platform/campaignFolders.js'
import { ensureNotLoreMarker } from '../../../platform/loreRoot.js'
import { NOT_LORE_MARKER_FILENAME } from '../../../../shared/contracts/browserFolder.js'
import { oneAtATime } from '../../../platform/oneAtATime.js'
import { slog } from '../../../platform/slog.js'
import { startJob } from '../../../platform/statusLines.js'
import type { SessionNoteFile } from '../../../../shared/contracts/chronicleLibrary.js'
import type { KnownNote } from '../../../../shared/engine/pipeline/noteLinks.js'
import { namesPlayer, readable, readyToShare } from '../../../../shared/engine/pipeline/readyToShare.js'
import { quoteSets } from '../../../../shared/engine/pipeline/mainQuotes.js'
import { noteName, sessionNote } from '../../../../shared/engine/pipeline/sessionNote.js'
import { hasCondensedVersion, type CondenseOutput, type ExtrasOutput } from '../../../../shared/engine/pipeline/types.js'
import { inTurn, readChronicle, writeChronicle, type SavedChronicle } from './savedChronicles.js'
import { removeOwn, writeBeside } from './writeBeside.js'

const MARKER_NOTE =
  "Your sessions as notes, written by Tusk's Tomes to copy into your vault. They repeat the saved chronicles, so lore indexers skip this folder.\n"

/** What a note needs from other features, handed over once at start-up
 *  (server/index.ts): the lore feature imports this one. */
export type NoteSources = {
  settings: () => Promise<{ sessionNotes: boolean; sharePlayerNames: boolean }>
  /** The notes in the campaign's own vault, for the links. */
  notesOf: (campaignId: string | undefined) => Promise<KnownNote[]>
}

let sources: NoteSources | null = null
export function writeNotesWith(from: NoteSources): void {
  sources = from
}

/** `whole` puts the full chronicle in, where a short version would stand for it. */
function noteText(rec: SavedChronicle, playerNames: boolean, notes: KnownNote[], whole = false): string {
  const { chronicle, groundedTranscript: transcript } = rec
  const saved = readable(rec as { extras?: ExtrasOutput; condensed?: CondenseOutput })
  const session = { chronicle, ...saved }
  const shared = readyToShare(session, { playerNames, transcript })
  // A link shows the note's name, which may say who plays the character.
  const tells = namesPlayer(session, transcript)
  const linkable = playerNames ? notes : notes.filter(({ note }) => !tells(note))
  return sessionNote({ ...rec, ...shared }, !whole && hasCondensedVersion(shared.condensed) ? 'short' : 'full', linkable)
}

/** A session nobody gave a number has the day it was saved, not a "Session 0". */
function fileName({ sessionNumber, createdAt }: SavedChronicle): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(createdAt ?? '')?.[0]
  return `${sessionNumber > 0 ? noteName(sessionNumber) : day ? `Session of ${day}` : 'Session'}.md`
}

/** The folder for the notes, and the one to mark so they are not read back as
 *  lore. A folder of this name that was the user's own already stays what it
 *  was: only a part that is Tomes' own is marked. */
async function foldersIn(notesRoot: string, notesDir: string): Promise<{ dir: string; marked: string }> {
  const inside = await fs.readdir(notesRoot).catch(() => [] as string[])
  if (!inside.length || inside.includes(NOT_LORE_MARKER_FILENAME)) return { dir: notesDir, marked: notesRoot }
  const dir = notesDir === notesRoot ? path.join(notesRoot, 'Sessions') : notesDir
  return { dir, marked: dir }
}

/** Where a session's note goes, and what its record says of the one it has. */
async function placeOf(rec: SavedChronicle, { noteFile, noteMark }: SavedChronicle = rec) {
  const { notesDir, notesRoot, saveRoot } = await foldersOf(await findCampaign(rec), rec.campaign)
  if (!notesDir || !notesRoot || !saveRoot) return null
  const relative = (absPath: string) => path.relative(saveRoot, absPath).split(path.sep).join('/')
  const own = noteFile ? { path: noteFile, mark: noteMark, relative } : undefined
  const { dir, marked } = await foldersIn(notesRoot, notesDir)
  return { absPath: path.join(dir, fileName(rec)), marked, relative, own }
}

async function writeNote(id: string, playerNames: boolean, notes: KnownNote[], before?: SavedChronicle): Promise<SavedChronicle | null> {
  const rec = await readChronicle(id)
  if (!rec?.chronicle?.trim()) return null
  const place = await placeOf(rec)
  if (!place) return null
  await ensureNotLoreMarker(place.marked, MARKER_NOTE)
  const { absPath, mark, unchanged } = await writeBeside(place.absPath, noteText(rec, playerNames, notes), place.own, { ownOnly: true })
  if (unchanged) return rec
  const old = before && (await placeOf(before, rec))
  const written = await writeChronicle({ ...rec, noteFile: place.relative(absPath), noteMark: mark })
  if (old?.own && old.absPath !== place.absPath) await removeOwn(old.absPath, old.own)
  return written
}

/** The quotes as a note tells them: going through them one by one changes no
 *  note until the last. */
const told = (extras: unknown) => {
  const { extras: saved } = readable({ extras: extras as ExtrasOutput | undefined })
  if (!saved) return extras
  const { parts, jokes, more } = quoteSets(saved)
  return [{ ...saved, quotes: undefined }, parts, jokes, more].map((x) => JSON.stringify(x, (key, value) => (key === 'choice' ? undefined : value)))
}

/** Whether a change to a session is one its note shows. */
const says = ({ campaign, sessionNumber, playedOn, chronicle, extras, condensed, groundedTranscript }: SavedChronicle) =>
  JSON.stringify([campaign, sessionNumber, playedOn, chronicle, told(extras), condensed, groundedTranscript])

// Each reads the user's vault, so several changes at once wait for each other.
const queue = oneAtATime()

/** How long a vault, on a network drive for one, may take before the note goes
 *  without links. */
const VAULT_WAIT_MS = 60_000
const inTime = async <T>(work: Promise<T>, otherwise: T): Promise<T> => {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<T>((done) => (timer = setTimeout(done, VAULT_WAIT_MS, otherwise)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** A vault that can't be read now costs the links, not the note. */
const linksFor = (from: NoteSources, rec: SavedChronicle) => inTime(from.notesOf(rec.campaignId).catch(() => []), [])

/** The note of a session as it would be saved now, for the page to hand over
 *  where the Output folder is out of the user's reach. */
export async function sessionNoteOf(rec: SavedChronicle, whole: boolean): Promise<SessionNoteFile> {
  if (!sources) throw new Error('Session notes are not set up yet.')
  const [{ sharePlayerNames }, notes] = await Promise.all([sources.settings(), linksFor(sources, rec)])
  return { name: fileName(rec), text: noteText(rec, sharePlayerNames, notes, whole) }
}

/** Once every note begun so far is written. */
export const notesWritten = (): Promise<void> => queue(async () => {})

/** Write a saved session's note as the session is now. `before` is the session
 *  as it was: with nothing new to say, nothing is written. Never throws:
 *  the session itself is saved, and its next change tries again. */
export async function saveSessionNote(rec: SavedChronicle, before?: SavedChronicle): Promise<void> {
  const from = sources
  if (!from || (before && says(before) === says(rec))) return
  return queue(async () => {
    const { sessionNotes, sharePlayerNames } = await from.settings()
    if (!sessionNotes) return
    const job = startJob('Writing the session as an Obsidian note')
    try {
      const notes = await linksFor(from, rec)
      await inTurn(() => writeNote(rec.id, sharePlayerNames, notes, before))
      job.finish()
    } catch (err) {
      job.fail()
      throw err
    }
  }).catch((err: Error) => {
    slog('library', { event: 'session-note-failed', error: err.message })
  })
}
