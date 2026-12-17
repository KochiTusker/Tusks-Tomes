// Choosing an Obsidian vault in the browser's own folder window, and sending
// its notes to Tusk's Tomes. The same as Tusk's Vault's, copied rather than
// shared.
//
// For when Tusk's Tomes runs somewhere that cannot open a folder window on
// this computer (a cloud host, a container with no vault mounted): the
// server's pick-folder answers 'unavailable', and the browser opens its own. Chrome and Edge open the system's full folder
// window (showDirectoryPicker) and can remember the folder for next time
// other browsers open their folder upload window
// (`<input type='file' webkitdirectory>`), which asks again each time.
//
// The folder is only ever read. Its Markdown notes are sent to the server,
// which keeps them for as long as it runs
// (server/features/lore/services/browserCopy.ts); the rules for what is sent
// are shared with the server (shared/contracts/browserFolder.ts).

import {
  BROWSER_COPY_BATCH_BYTES,
  BROWSER_COPY_BATCH_FILES,
  BROWSER_COPY_MAX_FILE_BYTES,
  BROWSER_COPY_MAX_FILES,
  BROWSER_COPY_MAX_TOTAL_BYTES,
  copyFolderName,
  isCopyablePath,
  type BrowserCopyFile,
} from '@shared/contracts/browserFolder'
import { apiJson } from '@/platform/apiClient'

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
  | { name: string; handle: DirHandle }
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

/** Every note in the folder, as the server takes them, whether it is an
 *  Obsidian vault (has a `.obsidian` folder), and how many notes were left
 *  out for being past the limits the server keeps. */
async function readFolder(
  folder: ChosenFolder,
  onProgress: (p: CopyProgress) => void
): Promise<{ notes: BrowserCopyFile[]; isObsidianVault: boolean; skipped: number }> {
  const found: Array<{ path: string; file: () => Promise<File> }> = []
  let isObsidianVault = false
  let skipped = 0
  if ('handle' in folder) {
    const walk = async (dir: DirHandle, prefix: string, depth: number): Promise<void> => {
      for await (const entry of dir.values()) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (entry.kind === 'directory') {
          if (depth === 0 && entry.name === '.obsidian') isObsidianVault = true
          if (!entry.name.startsWith('.') && depth < 12) await walk(entry, rel, depth + 1)
        } else if (isCopyablePath(rel)) {
          if (found.length < BROWSER_COPY_MAX_FILES) found.push({ path: rel, file: () => entry.getFile() })
          else skipped++
        }
      }
    }
    await walk(folder.handle, '', 0)
  } else {
    for (const f of folder.files) {
      const rel = ((f as File & { webkitRelativePath?: string }).webkitRelativePath ?? f.name).split('/').slice(1).join('/')
      if (rel.startsWith('.obsidian/')) isObsidianVault = true
      if (!isCopyablePath(rel)) continue
      if (found.length < BROWSER_COPY_MAX_FILES) found.push({ path: rel, file: async () => f })
      else skipped++
    }
  }
  const notes: BrowserCopyFile[] = []
  let total = 0
  for (const [i, item] of found.entries()) {
    const file = await item.file()
    // Stop reading at the server's limit for the whole folder, rather than
    // hold the rest in memory only for the server to refuse it.
    if (file.size > BROWSER_COPY_MAX_FILE_BYTES || total + file.size > BROWSER_COPY_MAX_TOTAL_BYTES) {
      skipped++
      continue
    }
    total += file.size
    notes.push({ path: item.path, text: await file.text(), modifiedMs: file.lastModified })
    if (i % 50 === 0) onProgress({ phase: 'reading', done: i, total: found.length })
  }
  return { notes, isObsidianVault, skipped }
}

/** Read the folder and send it. Answers the copy's path and name, or throws
 *  with the server's reason. */
export async function sendFolderToTomes(
  folder: ChosenFolder,
  onProgress: (p: CopyProgress) => void,
): Promise<{ path: string; name: string; notes: number; skipped: number }> {
  const read = await readFolder(folder, onProgress)
  const { notes, isObsidianVault } = read
  let refused = 0 // by the server, for a name it can't hold
  const { uploadId } = await apiJson<{ uploadId: string }>('/api/obsidian/copy/begin', {
    method: 'POST',
    body: { name: folder.name },
    errorMode: 'json',
  })
  const encoder = new TextEncoder()
  let batch: BrowserCopyFile[] = []
  let bytes = 0
  let sent = 0
  const flush = async () => {
    if (!batch.length) return
    const r = await apiJson<{ received: number; skipped: number }>('/api/obsidian/copy/files', {
      method: 'POST',
      body: { uploadId, files: batch },
      errorMode: 'json',
    })
    refused += r.skipped
    sent += batch.length
    onProgress({ phase: 'sending', done: sent, total: notes.length })
    batch = []
    bytes = 0
  }
  for (const note of notes) {
    const size = encoder.encode(JSON.stringify(note)).length + 1 // as sent
    if (batch.length && (bytes + size > BROWSER_COPY_BATCH_BYTES || batch.length >= BROWSER_COPY_BATCH_FILES)) await flush()
    batch.push(note)
    bytes += size
  }
  await flush()
  const done = await apiJson<{ path: string; name: string }>('/api/obsidian/copy/finish', {
    method: 'POST',
    body: { uploadId, isObsidianVault },
    errorMode: 'json',
  })
  // Remembered only once the folder has been read, so Reconnect never offers
  // a folder other than the one Tomes holds.
  if ('handle' in folder) await rememberFolder(folder.handle)
  return { ...done, notes: notes.length - refused, skipped: read.skipped + refused }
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
const KEY = 'obsidian-vault'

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

async function rememberFolder(handle: DirHandle): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(handle, KEY)
  } catch {
    // A browser that cannot store the handle just asks again next time.
  }
}

/** The folder chosen last time in this browser, if it kept one and it is
 *  the folder the copy named `copyName` was read from. */
export async function rememberedFolder(copyName: string): Promise<ChosenFolder | null> {
  const db = await openDb()
  if (!db) return null
  const handle = await new Promise<DirHandle | null>(resolve => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY)
      req.onsuccess = () => resolve((req.result as DirHandle | undefined) ?? null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return handle && copyFolderName(handle.name) === copyName ? { name: handle.name, handle } : null
}

/** Ask to read the remembered folder again. Must run inside a click. */
export async function allowReading(folder: ChosenFolder): Promise<boolean> {
  if (!('handle' in folder)) return true
  const h = folder.handle
  if ((await h.queryPermission?.({ mode: 'read' })) === 'granted') return true
  return (await h.requestPermission?.({ mode: 'read' })) === 'granted'
}

export type PickedVault = { ok: true; path: string } | { ok: false; reason: string; detail?: string }

/** Set once Tomes has said it has no folder window of its own, so later clicks
 *  open the browser's window straight from the click, as browsers require. */
let browserWindowOnly = false

/** A vault folder for a click on Browse…: the computer's own folder window
 *  when Tomes can open one, else the browser's (a container or a cloud host),
 *  whose notes come over as a copy kept while Tomes runs. */
export async function pickVaultFolder(
  deps: {
    fetchImpl?: typeof fetch
    choose?: () => Promise<ChosenFolder | null>
    send?: (folder: ChosenFolder) => Promise<{ path: string }>
    /** Ask Tomes for its own folder window first (default: until it has said it has none). */
    askTomesFirst?: boolean
  } = {},
): Promise<PickedVault> {
  const fetchImpl = deps.fetchImpl ?? fetch
  const choose = deps.choose ?? chooseFolderInBrowser
  const send = deps.send ?? ((folder: ChosenFolder) => sendFolderToTomes(folder, () => undefined))
  if (deps.askTomesFirst ?? !browserWindowOnly) {
    const picked = (await fetchImpl('/api/obsidian/pick-folder', { method: 'POST' })
      .then((r) => r.json())
      .catch(() => null)) as { ok?: boolean; path?: string; reason?: string; detail?: string } | null
    if (picked?.ok && picked.path) return { ok: true, path: picked.path }
    if (picked?.reason !== 'unavailable') return { ok: false, reason: picked?.reason ?? 'error', detail: picked?.detail }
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
  return { ok: true, path: (await send(folder)).path }
}
