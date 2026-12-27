// An Input folder chosen in the browser, kept in Tusk's Tomes' own data
// directory.
//
// Where Tusk's Tomes cannot open a folder window on the user's computer (a
// cloud host, a container with no folder mounted), the browser opens its own,
// reads the documents of the folder picked (notes, text files, PDFs and Word
// files: whatever the lore reader takes) and sends them here. They are written
// to a folder in the app's data directory, and that folder then stands in for
// the Input folder path: grounding, the alias index and the vault map read it
// exactly as they read a folder on disk, so there is no second way of reading
// one.
//
// It survives a restart. The data directory is the one the app already keeps
// its settings beside (in the Docker version, the volume that outlives the
// container), so a saved Input folder never points at a copy that vanished.
// Refreshing it sends only what changed: the browser lists every note's size
// and date (planBrowserCopy), the server answers which notes it needs and
// which it holds that the folder no longer has, and only those travel. A note
// the folder dropped is removed from this copy, never from the user's folder:
// the browser only ever reads that.
//
// Nor does the copy lose a note without a yes: a folder that is empty, half
// synced, or another one of the same name looks just like one whose notes were
// deleted. What arrives waits in a staging folder, and finishBrowserCopy names
// what would be lost and changes nothing until it is told to drop it.
//
// What Tomes derives from a copy (the alias index, the vault map) is kept
// beside the copy rather than in the cache directory (derivedDirFor), so it
// goes when the copy goes. The Docker gate lets the Input folder setting name
// the copies' folder (docker/gate/gate.mjs, BROWSER_COPY_DIR), which is why
// its place inside the data directory is fixed. Tusk's Vault keeps its
// browser copies the same way.

import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cacheDir, dataDir } from '../../../platform/appData.js'
import {
  BROWSER_COPY_MAX_FILE_BYTES,
  BROWSER_COPY_MAX_FILES,
  BROWSER_COPY_MAX_TOTAL_BYTES,
  BROWSER_COPY_MISSING_EXAMPLES,
  copyFolderName,
  isBinaryCopyPath,
  isCopyablePath,
  planCopySync,
  type BrowserCopyFile,
  type BrowserCopyManifestEntry,
  type BrowserCopyMissing,
  type BrowserCopySyncPlan,
} from '../../../../shared/contracts/browserFolder.js'
import type { NotesListing } from '../../../../shared/contracts/notesChanges.js'

/** The copies' area inside the data directory. */
export const BROWSER_COPY_DIRNAME = 'input-copies'
const root = () => path.join(dataDir(), BROWSER_COPY_DIRNAME)
const foldersDir = () => path.join(root(), 'folders')
const manifestsDir = () => path.join(root(), 'manifests')
const stagingDir = () => path.join(root(), 'staging')
const derivedDir = () => path.join(root(), 'derived')

/** Where the copies and what was derived from them are, for a backup. */
export const browserCopyDirs = () => ({ folders: foldersDir(), derived: derivedDir() })

/** Where versions up to 2.9.2 kept a copy: the system's temporary directory,
 *  emptied whenever the container was recreated. A saved path that names a
 *  copy there is still recognised as a copy (its folder is gone, and the card
 *  offers to read it again), and the leftovers are cleared at boot. */
const LEGACY_DIRNAME = 'tusks-tomes-browser-copy'
const legacyRoot = () => path.join(os.tmpdir(), LEGACY_DIRNAME)
const legacyFoldersDir = () => path.join(legacyRoot(), 'vaults')

interface Held {
  size: number
  modifiedMs: number
}

interface Upload {
  id: string
  name: string
  /** The campaign open when it began; null when none was. */
  campaign: string | null
  dir: string
  /** Where what arrives waits until the upload finishes. */
  staged: string
  isObsidianVault: boolean
  /** The notes this upload asked for, and what the browser listed for each. */
  expect: Map<string, BrowserCopyManifestEntry>
  /** Those of them that arrived, waiting in `staged`. */
  arrived: Map<string, BrowserCopyManifestEntry>
  remove: string[]
  held: Record<string, Held>
  received: number
  bytes: number
}

/** One upload at a time: a new one abandons any other. */
let current: Upload | null = null

export type CopyResult<T> = ({ ok: true } & T) | { ok: false; error: string }

/** Boot housekeeping: drop what an upload that never finished left, and the
 *  temporary-directory copies of earlier versions. Never touches a finished
 *  copy. */
export function tidyBrowserCopies(): void {
  current = null
  try {
    fs.rmSync(stagingDir(), { recursive: true, force: true })
    fs.rmSync(legacyRoot(), { recursive: true, force: true })
  } catch (err) {
    console.warn(`[input-folder] could not clear old browser copies: ${(err as Error).message}`)
  }
}

function ensureRoot(): void {
  fs.mkdirSync(root(), { recursive: true, mode: 0o700 })
  fs.mkdirSync(foldersDir(), { recursive: true })
  fs.mkdirSync(manifestsDir(), { recursive: true })
}

function manifestPath(name: string): string {
  return path.join(manifestsDir(), `${name}.json`)
}

function readHeld(name: string): Record<string, Held> {
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath(name), 'utf8')) as { notes?: Record<string, Held> }
    const out: Record<string, Held> = {}
    for (const [p, v] of Object.entries(raw.notes ?? {})) {
      if (isCopyablePath(p) && Number.isFinite(v?.size) && Number.isFinite(v?.modifiedMs)) {
        out[p] = { size: v.size, modifiedMs: v.modifiedMs }
      }
    }
    return out
  } catch {
    return {}
  }
}

/** What the copy holds: its record, plus any note on disk the record lacks (a
 *  stop before the record was written, or a record that can't be read). Those
 *  never count as unchanged, so they are sent again, or asked about. */
function heldNotes(name: string, dir: string): Record<string, Held> {
  const held = readHeld(name)
  if (!fs.existsSync(dir)) return held
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const rel = path.relative(dir, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
    if (isCopyablePath(rel)) held[rel] ??= { size: -1, modifiedMs: -1 }
  }
  return held
}

/** What the copy of that name holds, as the folder it came from listed it. */
export const browserCopyListing = (name: string): NotesListing => heldNotes(name, path.join(foldersDir(), name))

function writeHeld(name: string, notes: Record<string, Held>): void {
  const file = manifestPath(name)
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  fs.writeFileSync(tmp, JSON.stringify({ notes }), 'utf8')
  fs.renameSync(tmp, file)
}

/** Start refreshing a folder: the browser lists its notes (never their
 *  text), and the answer says which to send. A folder Tomes has not copied
 *  yet answers 'send everything'. `leftOut` names notes the folder has but the
 *  browser may not send (too big, past the limit): what the copy holds of
 *  those stays. `campaign` is the one the folder is for. */
export function planBrowserCopy(
  name: unknown,
  isObsidianVault: unknown,
  listed: unknown,
  leftOut?: unknown,
  campaign: string | null = null,
): CopyResult<{ uploadId: string; name: string } & BrowserCopySyncPlan> {
  if (typeof name !== 'string' || !name.trim()) return { ok: false, error: "Give the folder's name." }
  if (!Array.isArray(listed)) return { ok: false, error: 'files must be a list.' }
  if (listed.length > BROWSER_COPY_MAX_FILES) {
    return { ok: false, error: "That folder is bigger than Tusk's Tomes reads as a folder." }
  }
  const entries: BrowserCopyManifestEntry[] = []
  const seen = new Set<string>()
  let declared = 0
  for (const raw of listed as Partial<BrowserCopyManifestEntry>[]) {
    const rel = raw?.path
    const size = Number(raw?.size)
    const when = Number(raw?.modifiedMs)
    if (typeof rel !== 'string' || !isCopyablePath(rel) || seen.has(rel)) continue
    if (!Number.isFinite(size) || size < 0 || size > BROWSER_COPY_MAX_FILE_BYTES) continue
    seen.add(rel)
    declared += size
    entries.push({ path: rel, size, modifiedMs: Number.isFinite(when) ? when : 0 })
  }
  if (declared > BROWSER_COPY_MAX_TOTAL_BYTES) {
    return { ok: false, error: "That folder is bigger than Tusk's Tomes reads as a folder." }
  }
  try {
    ensureRoot()
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
  const folder = copyFolderName(name)
  const dir = path.join(foldersDir(), folder)
  const held = heldNotes(folder, dir)
  const plan = planCopySync(held, entries, rel => fs.existsSync(path.join(dir, ...rel.split('/'))))
  const stillThere = new Set(Array.isArray(leftOut) ? leftOut.slice(0, BROWSER_COPY_MAX_FILES) : [])
  plan.remove = plan.remove.filter(rel => !stillThere.has(rel))
  fs.rmSync(stagingDir(), { recursive: true, force: true })
  const id = randomBytes(12).toString('hex')
  current = {
    id,
    name: folder,
    campaign,
    dir,
    staged: path.join(stagingDir(), id),
    isObsidianVault: isObsidianVault === true,
    expect: new Map(plan.send.map(p => [p, entries.find(e => e.path === p)!])),
    arrived: new Map(),
    remove: plan.remove,
    held,
    received: 0,
    bytes: 0,
  }
  return { ok: true, uploadId: id, name: folder, ...plan }
}

function upload(id: unknown): Upload | null {
  return current && typeof id === 'string' && id === current.id ? current : null
}

/** The campaign an upload is for; undefined when the upload has ended. */
export const uploadCampaign = (id: unknown): string | null | undefined => upload(id)?.campaign

/** End an upload the user said no to. */
export function cancelBrowserCopy(id: unknown): boolean {
  if (!upload(id)) return false
  abandonUpload()
  return true
}

/** End an upload that can't go on, and give back the space it took. */
function abandonUpload(): void {
  current = null
  fs.rmSync(stagingDir(), { recursive: true, force: true })
}

/** Failures of the disk, not of one odd file name. */
const DISK_FAILURES = new Set(['ENOSPC', 'EDQUOT', 'EIO', 'EROFS', 'EMFILE', 'ENFILE'])

/** Add a batch of notes the plan asked for. A note the rules refuse (or the
 *  plan did not ask for) is skipped and counted, not fatal: one odd file
 *  name should not cost the user the whole folder. */
export function addBrowserCopyFiles(id: unknown, files: unknown): CopyResult<{ received: number; skipped: number }> {
  const up = upload(id)
  if (!up) return { ok: false, error: 'That upload has ended. Choose the folder again.' }
  if (!Array.isArray(files)) return { ok: false, error: 'files must be a list.' }
  let received = 0
  let skipped = 0
  for (const raw of files as Partial<BrowserCopyFile>[]) {
    const rel = raw?.path
    const text = raw?.text
    const asked = typeof rel === 'string' ? up.expect.get(rel) : undefined
    if (typeof rel !== 'string' || typeof text !== 'string' || !asked || !isCopyablePath(rel)) {
      skipped++
      continue
    }
    // A pdf or docx is bytes and arrives as base64; a text file arrives as
    // text. One that arrives the other way is not what the reader expects.
    const binary = isBinaryCopyPath(rel)
    if (binary !== (raw.encoding === 'base64')) {
      skipped++
      continue
    }
    // Refused before it is decoded: a base64 string this long cannot be
    // a file within the limit.
    if (binary && text.length > Math.ceil(BROWSER_COPY_MAX_FILE_BYTES / 3) * 4 + 4) {
      skipped++
      continue
    }
    const data = binary ? Buffer.from(text, 'base64') : Buffer.from(text, 'utf8')
    const bytes = data.length
    // Listed with text but read as nothing (a file still syncing): not arrived,
    // so the copy keeps what it had and the next refresh asks for it again.
    if (bytes === 0 && asked.size > 0) {
      skipped++
      continue
    }
    if (bytes > BROWSER_COPY_MAX_FILE_BYTES) {
      skipped++
      continue
    }
    if (up.received >= BROWSER_COPY_MAX_FILES || up.bytes + bytes > BROWSER_COPY_MAX_TOTAL_BYTES) {
      return { ok: false, error: "That folder is bigger than Tusk's Tomes reads as a folder." }
    }
    const abs = path.join(up.staged, ...rel.split('/'))
    // isCopyablePath already refuses every way out; this is the second lock.
    if (!abs.startsWith(up.staged + path.sep)) {
      skipped++
      continue
    }
    try {
      fs.mkdirSync(path.dirname(abs), { recursive: true })
      fs.writeFileSync(abs, data)
    } catch (err) {
      if (DISK_FAILURES.has((err as NodeJS.ErrnoException).code ?? '')) {
        abandonUpload()
        console.error('[input-folder] could not write the copy:', err)
        return { ok: false, error: "Tomes couldn't write its copy of the folder. The disk may be full. Nothing was changed." }
      }
      // A name the copy can't hold (a note and a folder both called a.md).
      skipped++
      continue
    }
    const when = Number(raw.modifiedMs)
    if (Number.isFinite(when) && when > 0 && when < 8.64e15) {
      fs.utimesSync(abs, new Date(when), new Date(when))
    }
    up.arrived.set(rel, asked)
    up.expect.delete(rel)
    up.bytes += bytes
    up.received++
    received++
  }
  return { ok: true, received, skipped }
}

/** Drop folders left empty by removals, up to (never including) the copy. */
function pruneEmptyDirs(dir: string, stop: string): void {
  let at = dir
  while (at.startsWith(stop + path.sep)) {
    try {
      fs.rmdirSync(at)
    } catch {
      return
    }
    at = path.dirname(at)
  }
}

const under = (dir: string, rel: string) => path.join(dir, ...rel.split('/'))

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/** The notes the copy holds that finishing would lose: gone from the folder, or
 *  arrived empty when they were not. A note moved or renamed in the folder is
 *  not lost: the same bytes arrived under a new path. */
function notesLost(up: Upload): BrowserCopyMissing | null {
  const before = Object.keys(up.held).filter(rel => sizeOf(under(up.dir, rel)) > 0)
  const remove = new Set(up.remove)
  const gone = before.filter(rel => remove.has(rel) || (up.arrived.has(rel) && sizeOf(under(up.staged, rel)) === 0))
  const had = new Set(before)
  const lost = nowhereIn(gone, up.dir, [...up.arrived.keys()].filter(rel => !had.has(rel)).map(rel => under(up.staged, rel)))
  if (lost.length === 0) return null
  return { count: lost.length, held: before.length, examples: lost.slice(0, BROWSER_COPY_MISSING_EXAMPLES) }
}

/** The notes the copy of another folder holds that this upload would not: that
 *  copy goes once this one takes its place, so whatever kept a note from
 *  arriving (gone, empty, too big, a PDF in a vault) loses it. */
function notesLostFrom(other: string, up: Upload): BrowserCopyMissing | null {
  const dir = path.join(foldersDir(), other)
  const remove = new Set(up.remove)
  const here = new Map<string, string>()
  for (const rel of Object.keys(up.held)) if (!remove.has(rel)) here.set(rel.normalize('NFC'), under(up.dir, rel))
  for (const rel of up.arrived.keys()) here.set(rel.normalize('NFC'), under(up.staged, rel))
  for (const [rel, file] of here) if (sizeOf(file) === 0) here.delete(rel)
  const before = Object.keys(heldNotes(other, dir)).filter(rel => sizeOf(under(dir, rel)) > 0)
  const lost = nowhereIn(before.filter(rel => !here.has(rel.normalize('NFC'))), dir, [...here.values()])
  if (lost.length === 0) return null
  return { count: lost.length, held: before.length, examples: lost.slice(0, BROWSER_COPY_MISSING_EXAMPLES), otherFolder: true }
}

/** Those of `rels` in `dir` whose bytes are in none of `files`. Only sizes that
 *  could match are read. */
function nowhereIn(rels: string[], dir: string, files: string[]): string[] {
  const hash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  const sizes = new Set(rels.map(rel => sizeOf(under(dir, rel))))
  const there = new Set(files.filter(file => sizes.has(sizeOf(file))).map(hash))
  return there.size ? rels.filter(rel => !there.has(hash(under(dir, rel)))) : rels
}

/** Move what arrived into the copy, one rename each, and record it as the
 *  browser listed it, so the next refresh compares like with like (a file the
 *  browser decodes differently keeps its own size). Answers the notes whose
 *  place is still taken by a folder or file of the old layout. */
function placeArrived(up: Upload, rels: string[]): string[] {
  return rels.filter(rel => {
    try {
      fs.mkdirSync(path.dirname(under(up.dir, rel)), { recursive: true })
      fs.renameSync(under(up.staged, rel), under(up.dir, rel))
    } catch (err) {
      if (DISK_FAILURES.has((err as NodeJS.ErrnoException).code ?? '')) throw err
      return true
    }
    const { size, modifiedMs } = up.arrived.get(rel)!
    up.held[rel] = { size, modifiedMs }
    return false
  })
}

/** Finish: what arrived takes its place, the notes the folder no longer has go from the copy, the record of
 *  what the copy holds is saved, and the copy's path is handed back for the
 *  caller to use; other copies are tidied by dropUnusedCopies (./source/inputFolder.ts). What was derived
 *  from an earlier read of this folder stays: the vault map decides for itself
 *  whether it is stale. If notes would be lost, nothing changes and the answer
 *  says which (`lost`); the same call with `dropMissing` goes ahead.
 *  `inUse` is the copy read until now, which goes when it is another one. */
export function finishBrowserCopy(
  id: unknown,
  dropMissing = false,
  inUse: string | null = null,
):
  | CopyResult<{ path: string; name: string; added: number; removed: number; failed: number }>
  | { ok: false; error: string; lost: BrowserCopyMissing } {
  const up = upload(id)
  if (!up) return { ok: false, error: 'That upload has ended. Choose the folder again.' }
  const lost = dropMissing ? null : ((inUse !== null && inUse !== up.name && notesLostFrom(inUse, up)) || notesLost(up))
  if (lost) {
    const error = `${lost.count} of the ${lost.held} files Tusk's Tomes holds are missing or empty in that folder. Nothing was changed. Reload this page and refresh again to choose what happens to them.`
    return { ok: false, error, lost }
  }
  fs.mkdirSync(up.dir, { recursive: true })
  // New notes in first, so a stop in between leaves too much, never too little.
  const blocked = placeArrived(up, [...up.arrived.keys()])
  let removed = 0
  for (const rel of up.remove) {
    const abs = under(up.dir, rel)
    if (!abs.startsWith(up.dir + path.sep)) continue
    try {
      fs.rmSync(abs, { force: true })
      pruneEmptyDirs(path.dirname(abs), up.dir)
      removed++
    } catch {
      // Left behind: it is dropped from the record, so the next refresh
      // sees it as a note to remove again.
      continue
    }
    delete up.held[rel]
  }
  const failed = up.expect.size + placeArrived(up, blocked).length
  // The one thing the copy keeps of the folder's own settings: that it has
  // them, so the dashboard still says 'Obsidian vault'.
  const marker = path.join(up.dir, '.obsidian')
  if (up.isObsidianVault) fs.mkdirSync(marker, { recursive: true })
  else fs.rmSync(marker, { recursive: true, force: true })
  writeHeld(up.name, up.held)
  abandonUpload()
  return { ok: true, path: up.dir, name: up.name, added: up.received, removed, failed }
}

/** Forget every copy but the ones named. */
export function pruneBrowserCopies(...keep: Array<string | null>): void {
  let names: string[] = []
  try {
    names = fs.readdirSync(foldersDir())
  } catch {
    return
  }
  for (const other of names) {
    if (keep.includes(other)) continue
    // An upload into it would finish as a copy holding only what changed.
    if (current?.name === other) abandonUpload()
    fs.rmSync(path.join(foldersDir(), other), { recursive: true, force: true })
    fs.rmSync(path.join(derivedDir(), other), { recursive: true, force: true })
    fs.rmSync(manifestPath(other), { force: true })
  }
}

/** The folder's name, when this path is a browser copy (whether or not it
 *  still exists, and whether it is where copies are kept now or where
 *  versions up to 2.9.2 kept them); null for a folder read from disk. */
export function browserCopyName(folderPath: string): string | null {
  if (!folderPath) return null
  const parent = path.dirname(path.resolve(folderPath))
  return parent === path.resolve(foldersDir()) || parent === path.resolve(legacyFoldersDir())
    ? path.basename(folderPath)
    : null
}

/** Where what Tomes derives from a folder (its alias index, its vault map)
 *  is kept: beside a browser copy, so it goes with it; the cache directory
 *  for a folder read from disk. */
export function derivedDirFor(folderPath: string): string {
  const name = browserCopyName(folderPath)
  return name ? path.join(derivedDir(), name) : path.join(cacheDir(), 'obsidian-vault')
}
