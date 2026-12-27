// React-side client for /api/chronicle-library — the Saved Chronicles store.
//
// Finished runs are auto-saved here on completion (see RefinementTool) so a
// chronicle survives reloads/restarts/browser-clears. Separate from the
// grounding Knowledge Base and from the singular /api/chronicle markdown
// export.

import { apiJson } from '@shared/engine/platform/apiClient'
import type { ChronicleSummary, SessionLength, SessionNoteFile } from '@shared/contracts/chronicleLibrary'
import type { Played, PlayedChange } from '@shared/contracts/playedSession'
import type { CondenseOutput, DMAnswers, DMQuestion, ExtrasOutput, RefusalRecord } from '@/features/pipeline'

export type SavedChronicle = {
  id: string
  createdAt: string
  campaign: string
  sessionNumber: number
  provider?: string
  chronicle: string
  extras?: ExtrasOutput
  condensed?: CondenseOutput
  groundedTranscript?: string
  /** Before any name was corrected. */
  originalTranscript?: string
  /** Parts an AI refused or cut short, carried with the saved run so the Review
   *  & Repair panel works even after a reload or from the library. */
  refusals?: RefusalRecord[]
  /** DM audit questions + answers snapshotted so a Phase 2/3 repair launched
   *  from the library (fresh session, no live run state) has the context the
   *  per-chunk prompt needs. */
  dmQuestions?: DMQuestion[]
  dmAnswers?: DMAnswers
  /** The Markdown file it was last saved to, and the mark of what was written. */
  savedFile?: string
  savedFileMark?: string
  /** The Obsidian note Tomes keeps of it, from the top of the campaign's folder. */
  noteFile?: string
} & Played

export type { ChronicleSummary }

/** Input for saving a finished run. id/createdAt are assigned server-side. */
export type SaveChronicleInput = {
  campaign: string
  sessionNumber: number
  provider?: string
  chronicle: string
  extras?: ExtrasOutput
  condensed?: CondenseOutput
  groundedTranscript?: string
  /** Before any name was corrected. */
  originalTranscript?: string
  refusals?: RefusalRecord[]
  dmQuestions?: DMQuestion[]
  dmAnswers?: DMAnswers
  savedFile?: string
  savedFileMark?: string
} & Played

/** Fields that may change after the initial save (extras/condensed generated
 *  from the ChronicleView after the run first completes; refusals flip to
 *  repaired and the chronicle is re-spliced via the repair panel; the campaign
 *  and session when the user files the chronicle under another name). */
export type UpdateChronicleInput = Partial<
  Pick<
    SavedChronicle,
    | 'campaign'
    | 'sessionNumber'
    | 'chronicle'
    | 'extras'
    | 'condensed'
    | 'groundedTranscript'
    | 'originalTranscript'
    | 'refusals'
    | 'dmQuestions'
    | 'dmAnswers'
    | 'savedFile'
    | 'savedFileMark'
  >
> &
  Partial<PlayedChange>

export const CHRONICLE_LIBRARY_EVENT = 'sbts:chronicle-library-changed'

/** What the event carries when a session was deleted here. */
export type LibraryChange = { deleted?: string }

/** The library changed by another hand than this file's, such as a run on the
 *  server that saved its own chronicle. */
export function emitChronicleLibraryChanged(change: LibraryChange = {}): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<LibraryChange>(CHRONICLE_LIBRARY_EVENT, { detail: change }))
  }
}

const readList = () => apiJson<{ chronicles: ChronicleSummary[]; partial?: true }>('/api/chronicle-library', { errorMode: 'status' })

export const listChronicles = async (): Promise<ChronicleSummary[]> => (await readList()).chronicles

/** The same, or null while some can't be read now, as when a campaign's drive
 *  is away: one that is not listed then is not known to be deleted. */
export async function listEveryChronicle(): Promise<ChronicleSummary[] | null> {
  const { chronicles, partial } = await readList()
  return partial ? null : chronicles
}

/** How long the newest finished chronicles came out. */
export const sessionLengths = async (): Promise<SessionLength[]> =>
  (await apiJson<{ lengths: SessionLength[] }>('/api/chronicle-library/lengths', { errorMode: 'status' })).lengths

/** The sessions whose name, chronicle, quotes or transcript hold every word. */
export async function findChronicles(words: string, signal: AbortSignal): Promise<ChronicleSummary[]> {
  const { chronicles } = await apiJson<{ chronicles: ChronicleSummary[] }>(
    `/api/chronicle-library?find=${encodeURIComponent(words)}`,
    { signal, errorMode: 'status', errorPrefix: 'GET /api/chronicle-library' },
  )
  return chronicles
}

export async function getChronicle(id: string): Promise<SavedChronicle> {
  return apiJson<SavedChronicle>(`/api/chronicle-library/${encodeURIComponent(id)}`, {
    errorMode: 'status',
    errorPrefix: `GET /api/chronicle-library/${id}`,
  })
}

export const getSessionNote = (id: string, whole: boolean): Promise<SessionNoteFile> =>
  apiJson(`/api/chronicle-library/${encodeURIComponent(id)}/note${whole ? '?whole=1' : ''}`, { errorMode: 'text', bodySlice: 300 })

export async function saveChronicle(input: SaveChronicleInput): Promise<SavedChronicle> {
  const saved = await apiJson<SavedChronicle>('/api/chronicle-library', {
    method: 'POST',
    body: input,
    errorMode: 'text',
    bodySlice: 300,
  })
  emitChronicleLibraryChanged()
  return saved
}

export async function updateChronicle(
  id: string,
  patch: UpdateChronicleInput,
): Promise<SavedChronicle> {
  const updated = await apiJson<SavedChronicle>(`/api/chronicle-library/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: patch,
    errorMode: 'text',
    bodySlice: 300,
    errorPrefix: `PUT /api/chronicle-library/${id}`,
  })
  emitChronicleLibraryChanged()
  return updated
}

export async function deleteChronicle(id: string): Promise<void> {
  await apiJson<void>(`/api/chronicle-library/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    errorMode: 'status',
    errorPrefix: `DELETE /api/chronicle-library/${id}`,
    parse: 'none',
  })
  emitChronicleLibraryChanged({ deleted: id })
}
