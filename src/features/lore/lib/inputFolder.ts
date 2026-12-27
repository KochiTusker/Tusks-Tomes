// React-side client for /api/input-folder: the Input folder the AI reads for
// grounding. Reading it in the browser (Docker, cloud) goes through
// browserFolder.ts; this is the part every install shares.

import type { InputFolderStatus } from '@shared/contracts/inputFolder'
import type { NotesChanges } from '@shared/contracts/notesChanges'
import { loreCampaign } from '@shared/engine/lore/loreCampaign'
import { apiJson } from '@shared/engine/platform/apiClient'
import { confirmDifferent, type AskDifferent } from './browserFolder'
import { getLoreStatus } from './lore'

export type { InputFolderStatus }

/** How the Input folder is shown: the folder's name for a browser copy,
 *  its place on the owner's computer for a mounted folder, otherwise its path. */
export function inputFolderLabel(
  input: Pick<InputFolderStatus, 'name' | 'path' | 'browserCopy' | 'inputHostLabel'>,
): string {
  return input.browserCopy ? input.name : input.inputHostLabel || input.path
}

/** `counting` asks again while a big folder is being listed, without starting
 *  over. */
export async function getInputFolder(counting = false): Promise<InputFolderStatus> {
  return apiJson<InputFolderStatus>(`/api/input-folder${counting ? '?counting=1' : ''}`, { errorMode: 'text', bodySlice: 200 })
}

/** Where the Output folder is, as its owner knows it. Null when there is none. */
export async function outputFolderLabel(): Promise<string | null> {
  const [output, { outputHostLabel }] = await Promise.all([getLoreStatus(), getInputFolder()])
  if (output.inside) return 'Inside Docker'
  return output.found && output.loreRoot ? outputHostLabel || output.loreRoot : null
}

/** The folder read now, and what changed since the last time. */
export type FolderRead = InputFolderStatus & { read?: NotesChanges }

/** Ask the server to read a folder. When it answers that the folder looks like
 *  a different one, ask the user, and go ahead only on a yes; null on a no. */
async function readFolder(method: 'PUT' | 'POST', url: string, body: Record<string, unknown>, ask: AskDifferent): Promise<FolderRead | null> {
  const send = (extra: { replace?: true }) =>
    apiJson<FolderRead | { different: NotesChanges }>(url, { method, body: { ...body, ...extra }, errorMode: 'json', answers: [409] })
  let answer = await send({})
  if ('different' in answer) {
    if (!(await ask(answer.different))) return null
    answer = await send({ replace: true })
  }
  return 'different' in answer ? null : answer
}

/** Read a folder in place. The server only ever reads it. An empty path stops
 *  using the Input folder. `campaign` is the one that was open when the user
 *  began choosing: if another has been opened since, nothing is changed. Null
 *  when the user keeps the folder there was. */
export async function setInputFolder(path: string, campaign = loreCampaign(), ask = confirmDifferent): Promise<FolderRead | null> {
  return readFolder('PUT', '/api/input-folder', { path, campaign }, ask)
}

/** Read the folder in place again. A browser copy is refreshed by
 *  syncFolderToTomes instead, which needs the browser's own access. */
export async function refreshInputFolder(ask = confirmDifferent): Promise<FolderRead | null> {
  return readFolder('POST', '/api/input-folder/refresh', { campaign: loreCampaign() }, ask)
}
