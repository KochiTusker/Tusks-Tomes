// Choosing an Input folder in the browser's own folder window, and sending
// its notes to Tusk's Tomes. The same as Tusk's Vault's, copied rather than
// shared.
//
// For when Tusk's Tomes runs somewhere that cannot open a folder window on
// this computer (a cloud host, a container with no folder mounted): the
// server's pick answers 'unavailable', and the browser opens its own. Chrome
// and Edge open the system's full folder window (showDirectoryPicker) and can
// remember the folder for next time; other browsers open their folder upload
// window (`<input type='file' webkitdirectory>`), which asks again each time.
//
// The folder is only ever read. Refreshing it lists every note's size and
// date, asks the server which it needs, and sends only those: the server
// drops, from its own copy, the notes the folder no longer has. The rules for
// what is sent are shared with the server (shared/contracts/browserFolder.ts).

import {
  BROWSER_COPY_BATCH_BYTES,
  BROWSER_COPY_BATCH_FILES,
  BROWSER_COPY_MAX_FILE_BYTES,
  BROWSER_COPY_MAX_FILES,
  BROWSER_COPY_MAX_TOTAL_BYTES,
  NOT_LORE_MARKER_FILENAME,
  copyFolderName,
  isBinaryCopyPath,
  isCopyablePath,
  missingFilesQuestion,
  type BrowserCopyFile,
  type BrowserCopyManifestEntry,
  type BrowserCopyMissing,
  type BrowserCopySyncPlan,
} from '@shared/contracts/browserFolder'
import type { InputFolderStatus } from '@shared/contracts/inputFolder'
import { compareNotes, differentFolderText, type NotesChanges, type NotesListing } from '@shared/contracts/notesChanges'
import { loreCampaign } from '@shared/engine/lore/loreCampaign'
import { apiJson } from '@shared/engine/platform/apiClient'

// The parts of the File System Access API used here, declared locally: not
// every TypeScript DOM library has them yet.
interface DirHandle {
  kind: 'directory'
  name: string
  values(): AsyncIterable<DirHandle | FileHandle>
  queryPermission?(o: { mode: 'read' }): Promise<PermissionState>
  requestPermission?(o: { mode: 'read' }): Promise<PermissionState>
}
interface FileHandle {
  kind: 'file'
  name: string
  getFile(): Promise<File>
}
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: 'read' }) => Promise<DirHandle> }

/** A folder the user chose: a handle (Chrome, Edge) or a list of files. */
export type ChosenFolder =
  | { name: string; handle: DirHandle; remembered?: true }
  | { name: string; files: File[] }

export interface CopyProgress {
  phase: 'reading' | 'sending'
  done: number
  total: number
}

/** Open the folder window. Must run inside the click that asked for it.
 *  Resolves null when the user closes the window without choosing. */
export async function chooseFolderInBrowser(): Promise<ChosenFolder | null> {
  const picker = (window as PickerWindow).showDirectoryPicker
  if (picker) {
    try {
      const handle = await picker.call(window, { id: 'tusks-tomes-vault', mode: 'read' })
      return { name: handle.name, handle }
    } catch (err) {
      if ((err as Error).name === 'AbortError') return null
      throw err
    }
  }
  return pickWithInput()
}

function pickWithInput(): Promise<ChosenFolder | null> {
  return new Promise(resolve => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.setAttribute('webkitdirectory', '')
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])]
      const first = (files[0] as File & { webkitRelativePath?: string } | undefined)?.webkitRelativePath ?? ''
      resolve(files.length ? { name: first.split('/')[0] || 'Vault', files } : null)
    })
    input.addEventListener('cancel', () => resolve(null))
    input.click()
  })
}

/** A note as the browser lists it: no text yet. */
interface ListedNote extends BrowserCopyManifestEntry {
  read: () => Promise<Pick<BrowserCopyFile, 'text' | 'encoding'>>
}

/** A file's bytes as base64, in slices so a large file never builds one
 *  enormous argument list. */
async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

/** A document as the server takes it: text as it is, a pdf or docx as base64. */
async function readDocument(path: string, file: File): Promise<Pick<BrowserCopyFile, 'text' | 'encoding'>> {
  return isBinaryCopyPath(path) ? { text: await toBase64(file), encoding: 'base64' } : { text: await file.text() }
}

/** Every document in the folder, as the server takes them (an Obsidian vault
 *  only its Markdown notes, since the vault readers read nothing else),
 *  whether it is an Obsidian vault (has a `.obsidian` folder), and how many
 *  were left out for being past the limits the server keeps. A subfolder
 *  marked as not lore (Tomes' own Transcripts/) is left out. Reads no
 *  document's text. */
async function listFolder(
  folder: ChosenFolder,
): Promise<{ notes: ListedNote[]; isObsidianVault: boolean; skipped: number; leftOut: string[] }> {
  const found: Array<{ path: string; file: () => Promise<File> }> = []
  let isObsidianVault = false
  let skipped = 0
  const leftOut: string[] = []
  const leave = (rel: string) => {
    skipped++
    leftOut.push(rel)
  }
  if ('handle' in folder) {
    const walk = async (dir: DirHandle, prefix: string, depth: number): Promise<void> => {
      const entries: Array<DirHandle | FileHandle> = []
      for await (const entry of dir.values()) entries.push(entry)
      if (depth > 0 && entries.some(e => e.name === NOT_LORE_MARKER_FILENAME)) return
      for (const entry of entries) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.kind === 'directory') {
          if (depth === 0 && entry.name === '.obsidian') isObsidianVault = true
          if (!entry.name.startsWith('.') && depth < 12) {
            await walk(entry, rel, depth + 1).catch((err: unknown) => {
              // A subfolder went, not the folder.
              throw isFolderGone(err) ? new Error('The folder changed while it was being read. Try again in a moment.') : err
            })
          }
        } else if (isCopyablePath(rel)) {
          if (found.length < BROWSER_COPY_MAX_FILES) found.push({ path: rel, file: () => entry.getFile() })
          else leave(rel)
        }
      }
    }
    await walk(folder.handle, '', 0)
  } else {
    const listed = folder.files.map(f => ({
      f,
      rel: ((f as File & { webkitRelativePath?: string }).webkitRelativePath ?? f.name).split('/').slice(1).join('/'),
    }))
    const notLore = listed
      .filter(({ rel }) => rel.endsWith(`/${NOT_LORE_MARKER_FILENAME}`))
      .map(({ rel }) => rel.slice(0, -NOT_LORE_MARKER_FILENAME.length))
    for (const { f, rel } of listed) {
      if (rel.startsWith('.obsidian/')) isObsidianVault = true
      if (!isCopyablePath(rel) || notLore.some(dir => rel.startsWith(dir))) continue
      if (found.length < BROWSER_COPY_MAX_FILES) found.push({ path: rel, file: async () => f })
      else leave(rel)
    }
  }
  const notes: ListedNote[] = []
  let total = 0
  for (const item of found) {
    // Not read in a vault, but still there: a folder that became a vault keeps
    // the documents Tomes already holds.
    if (isObsidianVault && !item.path.toLowerCase().endsWith('.md')) {
      leftOut.push(item.path)
      continue
    }
    // One that went meanwhile (a folder still syncing): the copy keeps its own.
    const file = await item.file().catch((err: unknown) => {
      if (isFolderGone(err)) return null
      throw err
    })
    if (!file) {
      leave(item.path)
      continue
    }
    // Stop listing at the server's limit for the whole folder, rather than
    // offer the rest only for the server to refuse it.
    if (file.size > BROWSER_COPY_MAX_FILE_BYTES || total + file.size > BROWSER_COPY_MAX_TOTAL_BYTES) {
      leave(item.path)
      continue
    }
    total += file.size
    notes.push({ path: item.path, size: file.size, modifiedMs: file.lastModified, read: () => readDocument(item.path, file) })
  }
  return { notes, isObsidianVault, skipped, leftOut }
}

export interface SyncResult {
  status: InputFolderStatus
  /** What changed since the folder was last read; null the first time. */
  changes: NotesChanges | null
  /** Notes left out for being past the limits or refused by the server. */
  skipped: number
}

/** Asked before a folder that looks like a different one takes the place of
 *  the notes Tomes has. */
export type AskDifferent = (changes: NotesChanges) => boolean | Promise<boolean>

export const confirmDifferent: AskDifferent = (changes) =>
  window.confirm(`${differentFolderText(changes)}\n\nPress OK to use it. Press Cancel and nothing changes. Your own folders are never changed.`)

/** What Tomes last read for the open campaign (null when it has read nothing),
 *  and the name of the copy it is in, when it is one. */
const lastRead = () =>
  apiJson<{ notes: NotesListing | null; copy: string | null }>('/api/input-folder/last-read', { errorMode: 'json' })

/** The folder as Tomes would hold it: what it lists, and what it has but the
 *  browser may not send. */
function asRead(listing: Awaited<ReturnType<typeof listFolder>>, before: NotesListing): NotesListing {
  const now: NotesListing = {}
  for (const rel of listing.leftOut) if (Object.hasOwn(before, rel)) now[rel] = before[rel]
  for (const { path, size, modifiedMs } of listing.notes) now[path] = { size, modifiedMs }
  return now
}

export type FolderLook =
  /** The browser may read the folder, and this is what changed. */
  | { state: 'read'; changes: NotesChanges }
  /** It isn't where it was, or nothing is left in it. */
  | { state: 'gone' }
  /** The browser kept the folder, and wants a click before reading it again. */
  | { state: 'ask' }
  /** This browser did not keep the folder: it has to be chosen again. */
  | { state: 'choose' }

/** Look at the folder Tomes keeps a copy of, without a click and without
 *  sending anything. */
export async function lookAtFolder(copyName: string): Promise<FolderLook> {
  const folder = await rememberedFolder(copyName)
  if (!folder || !('handle' in folder)) return { state: 'choose' }
  if ((await folder.handle.queryPermission?.({ mode: 'read' })) !== 'granted') return { state: 'ask' }
  try {
    const before = (await lastRead()).notes ?? {}
    const changes = compareNotes(before, asRead(await listFolder(folder), before), true)
    return changes.now === 0 && changes.before > 0 ? { state: 'gone' } : { state: 'read', changes }
  } catch (err) {
    if (isFolderGone(err)) return { state: 'gone' }
    throw err
  }
}

/** The browser says the folder is not there any more. */
export function isFolderGone(err: unknown): boolean {
  return (err as Error | null)?.name === 'NotFoundError'
}

/** Bring Tomes' copy of the folder up to date and make it the Input folder:
 *  list every note, ask which the server needs, send only those, finish.
 *  Throws with the server's reason. The user is asked first when the folder
 *  looks like a different one, or when files Tomes holds are not in it;
 *  answers null when they say no, with nothing changed. `campaign` is the one
 *  open when the user began choosing: another may be opened meanwhile, and then
 *  the server changes nothing. */
export async function syncFolderToTomes(
  folder: ChosenFolder,
  onProgress: (p: CopyProgress) => void = () => undefined,
  ask: AskDifferent = confirmDifferent,
  campaign = loreCampaign(),
): Promise<SyncResult | null> {
  onProgress({ phase: 'reading', done: 0, total: 0 })
  const listing = await listFolder(folder)
  const { notes: before, copy } = await lastRead()
  const sameFolder = 'handle' in folder && folder.remembered === true
  // What this folder has but the browser may not send stays in its own copy
  // only: a folder of another name starts a new one.
  const kept = copy === copyFolderName(folder.name) ? before : {}
  const changes = before && compareNotes(before, asRead(listing, kept ?? {}), sameFolder)
  if (sameFolder && changes?.now === 0 && changes.before > 0) throw new DOMException('No notes are left in that folder.', 'NotFoundError')
  if (changes?.different && !(await ask(changes))) return null
  const plan = await apiJson<{ uploadId: string } & BrowserCopySyncPlan>('/api/input-folder/copy/plan', {
    method: 'POST',
    body: {
      name: folder.name,
      isObsidianVault: listing.isObsidianVault,
      campaign,
      files: listing.notes.map(({ path, size, modifiedMs }) => ({ path, size, modifiedMs })),
      ...(listing.leftOut.length ? { leftOut: listing.leftOut.slice(0, BROWSER_COPY_MAX_FILES) } : {}),
    },
    errorMode: 'json',
  })
  const wanted = new Set(plan.send)
  const toSend = listing.notes.filter(n => wanted.has(n.path))
  const encoder = new TextEncoder()
  let batch: BrowserCopyFile[] = []
  let bytes = 0
  let sent = 0
  const flush = async () => {
    if (!batch.length) return
    await apiJson('/api/input-folder/copy/files', {
      method: 'POST',
      body: { uploadId: plan.uploadId, files: batch },
      errorMode: 'json',
    })
    sent += batch.length
    onProgress({ phase: 'sending', done: sent, total: toSend.length })
    batch = []
    bytes = 0
  }
  for (const note of toSend) {
    const read = await note.read().catch((err: unknown) => {
      if (isFolderGone(err)) return null
      throw err
    })
    if (!read) continue // It went meanwhile: counted as left out.
    const file: BrowserCopyFile = { path: note.path, ...read, modifiedMs: note.modifiedMs }
    const size = encoder.encode(JSON.stringify(file)).length + 1 // as sent
    if (batch.length && (bytes + size > BROWSER_COPY_BATCH_BYTES || batch.length >= BROWSER_COPY_BATCH_FILES)) await flush()
    batch.push(file)
    bytes += size
  }
  await flush()
  const finishCopy = (answer?: { dropMissing: true } | { cancel: true }) =>
    apiJson<(InputFolderStatus & { failed: number }) | { lost: BrowserCopyMissing }>('/api/input-folder/copy/finish', {
      method: 'POST',
      body: { uploadId: plan.uploadId, ...answer },
      errorMode: 'json',
      answers: [409],
    })
  // Told already that none of them are in it; otherwise the ones that would go
  // are named first.
  let done = await finishCopy(changes?.different && changes.kept === 0 ? { dropMissing: true } : undefined)
  if ('lost' in done) {
    if (!confirm(missingFilesQuestion('Tomes', folder.name, done.lost))) {
      await finishCopy({ cancel: true })
      return null
    }
    done = await finishCopy({ dropMissing: true })
  }
  if ('lost' in done) return null // never: a yes drops them
  // Remembered only once the folder has been read, so Refresh never offers
  // a folder other than the one Tomes holds.
  if ('handle' in folder) await rememberFolder(folder.handle)
  return {
    status: done,
    changes,
    skipped: listing.skipped + done.failed,
  }
}

// ── Remembering the folder (Chrome, Edge) ───────────────────────────────
//
// A folder handle can be kept in IndexedDB, so after the server restarts the
// dashboard can offer 'Reconnect' instead of asking the user to find the
// folder again. The browser still asks the user to allow reading it, once
// per visit unless they choose 'allow on every visit'. Nothing about the
// folder leaves the browser by this: it is the browser's own record.

const DB = 'tusks-tomes-folders'
const STORE = 'handles'
/** Where versions up to 2.9.2 kept the one folder they remembered. */
const OLD_KEY = 'input-folder'

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

/** Each folder under the name of its copy, so every campaign's is kept. */
async function rememberFolder(handle: DirHandle): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(handle, copyFolderName(handle.name))
  } catch {
    // A browser that cannot store the handle just asks again next time.
  }
}

/** The folder the copy named `copyName` was read from, if this browser kept
 *  it. */
export async function rememberedFolder(copyName: string): Promise<ChosenFolder | null> {
  const db = await openDb()
  if (!db) return null
  const kept = (key: string) =>
    new Promise<DirHandle | null>(resolve => {
      try {
        const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
        req.onsuccess = () => resolve((req.result as DirHandle | undefined) ?? null)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  const handle = (await kept(copyName)) ?? (await kept(OLD_KEY))
  return handle && copyFolderName(handle.name) === copyName ? { name: handle.name, handle, remembered: true } : null
}

/** Ask to read the remembered folder again. Must run inside a click. */
export async function allowReading(folder: ChosenFolder): Promise<boolean> {
  if (!('handle' in folder)) return true
  const h = folder.handle
  if ((await h.queryPermission?.({ mode: 'read' })) === 'granted') return true
  return (await h.requestPermission?.({ mode: 'read' })) === 'granted'
}

export type PickedFolder =
  | { ok: true; path: string; name?: string; browserCopy?: boolean; skipped?: number }
  | { ok: false; reason: string; detail?: string }

/** Set once Tomes has said it has no folder window of its own, so later clicks
 *  open the browser's window straight from the click, as browsers require. */
let browserWindowOnly = false

/** An Input folder for a click on Change…: the computer's own folder window
 *  when Tomes can open one, else the browser's (a container or a cloud host),
 *  whose notes come over as a copy Tomes keeps. A folder the computer's window
 *  chose is only named here (the caller sets it); a copy is already the Input
 *  folder when this answers. */
export async function pickInputFolder(
  deps: {
    fetchImpl?: typeof fetch
    choose?: () => Promise<ChosenFolder | null>
    send?: (
      folder: ChosenFolder,
      onProgress?: (p: CopyProgress) => void,
    ) => Promise<{ status: { path: string; name?: string; browserCopy?: boolean }; skipped?: number } | null>
    onProgress?: (p: CopyProgress) => void
    /** Called when Tomes has no folder window of its own and includes a detail
     *  explaining the alternative (for example the Choose-Obsidian-Vault launcher). */
    onUnavailable?: (detail: string) => void
    /** Ask Tomes for its own folder window first (default: until it has said it has none). */
    askTomesFirst?: boolean
  } = {},
): Promise<PickedFolder> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const choose = deps.choose ?? chooseFolderInBrowser
  const openThen = loreCampaign()
  const send = deps.send ?? ((folder: ChosenFolder, onProgress?: (p: CopyProgress) => void) => syncFolderToTomes(folder, onProgress, confirmDifferent, openThen))
  if (deps.askTomesFirst ?? !browserWindowOnly) {
    const picked = (await fetchImpl('/api/input-folder/pick', { method: 'POST' })
      .then((r) => r.json())
      .catch(() => null)) as { ok?: boolean; path?: string; reason?: string; detail?: string } | null
    if (picked?.ok && picked.path) return { ok: true, path: picked.path }
    if (picked?.reason !== 'unavailable') return { ok: false, reason: picked?.reason ?? 'error', detail: picked?.detail }
    if (picked.detail?.trim()) deps.onUnavailable?.(picked.detail.trim())
    browserWindowOnly = true
  }
  let folder: ChosenFolder | null
  try {
    folder = await choose()
  } catch (err) {
    const name = (err as Error).name
    if (name === 'SecurityError' || name === 'NotAllowedError') {
      return { ok: false, reason: 'error', detail: 'your browser wants a fresh click to open its folder window. Click again' }
    }
    throw err
  }
  if (!folder) return { ok: false, reason: 'cancelled' }
  const result = deps.onProgress ? await send(folder, deps.onProgress) : await send(folder)
  if (!result) return { ok: false, reason: 'cancelled' }
  return {
    ok: true,
    path: result.status.path,
    ...(result.status.name ? { name: result.status.name } : {}),
    ...(result.status.browserCopy ? { browserCopy: true } : {}),
    ...(result.skipped ? { skipped: result.skipped } : {}),
  }
}
