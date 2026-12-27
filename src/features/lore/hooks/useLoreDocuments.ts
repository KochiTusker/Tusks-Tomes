import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { forgetAliasIndex } from '@shared/engine/lore/aliasIndexClient'
import { loreUrl } from '@shared/engine/lore/loreCampaign'
import { toKbDocument, type KBDocument, type LoreDocumentReply } from '@shared/engine/lore/kbDocument'
import { VAULT_MAP_DOC_ID } from '../../../../shared/contracts/vaultMap'
import type { UnreadableLoreFile } from '../../../../shared/contracts/loreProblem'

// Single in-memory cache shared across all consumers of useLoreDocuments.
// The KB tab, the Chronicle tab, and the Caption Repair tab all read from
// the same Tusks-Lore folder, so a single fetch on app boot is enough —
// per-tab refetches would just hammer the disk-walk + .docx parser.

/** Which folder produced the current documents: `obsidian-vault` and
 *  `input-folder` are the Input folder (a vault, or any other folder);
 *  `tusks-lore` is the Output folder, read when no Input folder is chosen or
 *  the one chosen cannot be read right now. */
export type LoreSource = 'tusks-lore' | 'obsidian-vault' | 'input-folder'

export type LoreDocumentsState = {
  status: 'idle' | 'loading' | 'ready' | 'missing' | 'error'
  documents: KBDocument[]
  /** Files in that folder that could not be read; absent when all could. */
  problems?: UnreadableLoreFile[]
  loreRoot: string | null
  /** The folder the current documents came from. Defaults to 'tusks-lore'
   *  (the server tags an Input folder's responses). */
  source: LoreSource
  /** Diagnostics surfaced by /api/lore/status when the folder isn't found. */
  notes: string[]
  error: string | null
}

const LORE_REFRESH_EVENT = 'sbts:lore-documents-updated'

let cache: LoreDocumentsState = {
  status: 'idle',
  documents: [],
  loreRoot: null,
  source: 'tusks-lore',
  notes: [],
  error: null,
}
let inflight: Promise<void> | null = null
/** Moves when another campaign is opened: an answer from before is not used. */
let reading = 0
let bootstrapped = false

type ServerResponse = {
  found?: boolean
  loreRoot?: string
  source?: LoreSource
  notes?: string[]
  problems?: UnreadableLoreFile[]
  documents?: LoreDocumentReply[]
  error?: string
}

function emitUpdate(next: LoreDocumentsState) {
  cache = next
  window.dispatchEvent(
    new CustomEvent<LoreDocumentsState>(LORE_REFRESH_EVENT, { detail: next }),
  )
}

/** Whether these are notes of the Input folder. A vault's map is kept by Tomes,
 *  so alone it says nothing about the folder. */
function hasInputNotes(source: LoreSource | undefined, documents: { id: string }[] = []): boolean {
  return source !== undefined && source !== 'tusks-lore' && documents.some((d) => d.id !== VAULT_MAP_DOC_ID)
}

/** `keepNotes`: nobody asked for this read, so notes already loaded stay when
 *  their folder has none now. Its drive is away: a container still shows its
 *  empty place. */
export async function refreshLoreDocuments(keepNotes = false): Promise<LoreDocumentsState> {
  if (inflight) {
    await inflight
    return cache
  }
  const mine = reading
  const loaded = cache
  const read = (async () => {
    emitUpdate({ ...cache, status: 'loading', error: null })
    try {
      const res = await fetch(loreUrl('/api/lore/documents'))
      const body = (await res.json()) as ServerResponse
      if (mine !== reading) return
      if (!res.ok) {
        throw new Error(body.error ?? `HTTP ${res.status}`)
      }
      if (keepNotes && hasInputNotes(loaded.source, loaded.documents) && !hasInputNotes(body.source, body.documents)) {
        emitUpdate(loaded)
        return
      }
      if (keepNotes) forgetAliasIndex()
      if (!body.found) {
        emitUpdate({
          status: 'missing',
          documents: [],
          loreRoot: null,
          source: body.source ?? 'tusks-lore',
          notes: body.notes ?? [],
          error: null,
        })
        return
      }
      const documents = (body.documents ?? []).map(toKbDocument)
      emitUpdate({
        status: 'ready',
        documents,
        problems: body.problems,
        loreRoot: body.loreRoot ?? null,
        source: body.source ?? 'tusks-lore',
        notes: [],
        error: null,
      })
    } catch (err) {
      if (mine !== reading) return
      emitUpdate({
        ...cache,
        status: 'error',
        error: (err as Error).message,
      })
    }
  })()
  inflight = read
  try {
    await read
  } finally {
    if (inflight === read) inflight = null
  }
  return cache
}

/** Sent when the notes folder was read, or is another campaign's now. */
export const NOTES_FOLDER_EVENT = 'sbts:notes-folder'

/** Other folders of the notes are read now: what is being read was asked for
 *  before that, and is not used. */
export async function readNotesAgain(): Promise<void> {
  reading += 1
  inflight = null
  forgetAliasIndex()
  await refreshLoreDocuments()
}

/** Another campaign was opened: forget the lore of the one before at once,
 *  then read the new one's. */
export async function readLoreAfresh(): Promise<void> {
  cache = { ...cache, documents: [], problems: undefined, loreRoot: null, notes: [] }
  window.dispatchEvent(new CustomEvent(NOTES_FOLDER_EVENT))
  await readNotesAgain()
}

/** How long a chronicle waits for notes to be read again: a drive that went to
 *  sleep must not hold it up for good. With none loaded yet, a first read of
 *  many notes gets longer. */
const READ_AGAIN_MS = 20_000
const FIRST_READ_MS = 60_000

/** The lore as it is now, for a chronicle this page is about to write: a folder
 *  may have changed or come back since the page read it. */
export async function readLoreForRun(): Promise<KBDocument[]> {
  const loaded = cache.documents
  // A read already under way may have begun before the last change.
  const fresh = Promise.resolve(inflight).then(() => refreshLoreDocuments(true)).then((state) => state.documents)
  const limit = loaded.length ? READ_AGAIN_MS : FIRST_READ_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<KBDocument[]>((resolve) => {
    timer = setTimeout(() => {
      if (!loaded.length) {
        toast.warning(
          "Your notes folder hasn't answered, so this chronicle is being written without your notes. To use them, press Stop, check the folder, then begin again.",
          { duration: 30_000 },
        )
      }
      resolve(loaded)
    }, limit)
  })
  return Promise.race([fresh, late]).finally(() => clearTimeout(timer))
}

/** The Input folder is there: read the lore when what is loaded is not from it,
 *  because it was away. While it is away, what is loaded stays. */
export function followInputFolder(missing: boolean): void {
  if (missing || cache.status === 'idle' || cache.status === 'loading') return
  if (hasInputNotes(cache.source, cache.documents)) return
  void refreshLoreDocuments(true)
}

/** Read-only view of the lore documents cache. Auto-fetches on first mount
 *  in the application; subsequent components share the cache. */
export function useLoreDocuments(): LoreDocumentsState & {
  refresh: () => Promise<void>
} {
  const [state, setState] = useState<LoreDocumentsState>(cache)

  useEffect(() => {
    const handler = (e: Event) => {
      setState((e as CustomEvent<LoreDocumentsState>).detail)
    }
    window.addEventListener(LORE_REFRESH_EVENT, handler)

    if (!bootstrapped) {
      bootstrapped = true
      void refreshLoreDocuments()
    } else {
      // Late mounter — sync with whatever's in the cache right now.
      setState(cache)
    }

    return () => window.removeEventListener(LORE_REFRESH_EVENT, handler)
  }, [])

  const refresh = useCallback(async () => {
    await refreshLoreDocuments()
  }, [])

  return { ...state, refresh }
}
