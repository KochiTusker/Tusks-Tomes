// Asking the server about backups, and saying what it answers.

import { apiJson } from '@shared/engine/platform/apiClient'
import { formatBytes } from '@shared/lib/format'
import type {
  BackupConsent,
  BackupPoint,
  BackupProblemCode,
  BackupResult,
  BackupStatus,
  RestorePreview,
  RestoreResult,
} from '@shared/contracts/backup'

const post = (path: string, body: object = {}) =>
  apiJson<BackupStatus>(`/api/backup/${path}`, { method: 'POST', body, errorMode: 'json' })

export interface RestoreChoice {
  place: string
  record: string
  includeRemoved: boolean
  includeOlder: boolean
}

export const getBackupStatus = () => apiJson<BackupStatus>('/api/backup/status', { errorMode: 'json' })
export const startBackup = (consent: BackupConsent) => post('run', consent)
export const checkBackup = (choice: RestoreChoice) => post('preview', choice)
export const startRestore = (choice: RestoreChoice & { token: string; acceptMissing: boolean }) => post('restore', choice)
export const stopBackup = () => post('stop')

/** The backups in the folder, newest first, then the app's own second copies. */
export async function listBackups(): Promise<BackupPoint[]> {
  const { points } = await apiJson<{ points: BackupPoint[] }>('/api/backup/points', { errorMode: 'json' })
  return points.sort((a, b) => Number(b.place === 'main') - Number(a.place === 'main') || b.createdAt.localeCompare(a.createdAt))
}

/** The questions a backup can stop with: what a yes means, what it is called,
 *  and what to be sure of first. */
export const YES_TO: Partial<Record<BackupProblemCode, { consent: BackupConsent; label: string; sure?: string }>> = {
  'other-backup': { consent: { join: true }, label: 'Keep both in this folder' },
  'many-gone': { consent: { manyGone: true }, label: 'Back up what is here', sure: 'Are you sure that work is really gone, and not on a drive that is away? The next backups will count it as deleted. Saying yes deletes nothing.' },
  'other-folder': { consent: { newFolder: true }, label: 'Use this folder from now on' },
  'unmarked-folder': { consent: { newFolder: true }, label: 'This is a new folder, use it', sure: 'Only say yes if you chose a new folder. If your drive is just not connected, press Cancel, connect it and restart Tomes. A yes starts a new backup in the empty folder.' },
}

const runs = (n: number) => `${n.toLocaleString()} unfinished ${n === 1 ? 'session' : 'sessions'}`
export const files = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'}`

/** The first few of a list, and how many more there are. */
export function some(names: string[], total = names.length): string {
  const shown = names.slice(0, 5)
  return shown.join(', ') + (total > shown.length ? ` and ${(total - shown.length).toLocaleString()} more` : '')
}

export function backupLine(r: BackupResult): string {
  const did = r.added + r.replaced === 0 ? 'Nothing new to copy' : [r.added ? `${files(r.added)} added` : '', r.replaced ? `${files(r.replaced)} updated` : ''].filter(Boolean).join(', ')
  const kept = r.removedInApp ? ` It also keeps ${files(r.removedInApp)} no longer in Tomes.` : ''
  return `${did}. The backup holds ${files(r.files)}, ${formatBytes(r.bytes)}.${kept}`
}

/** What bringing a backup back would do. Nothing here is ever replaced
 *  without its earlier version being kept, and the lines say so. */
export function previewLines(p: RestorePreview): string[] {
  const lines = [
    p.new ? `${files(p.new)} to bring back.` : '',
    p.same ? `${files(p.same)} already here and the same.` : '',
    p.different ? `${files(p.different)} different here. Yours stay, and the backup's versions are saved beside them.` : '',
    p.changedSince ? `${files(p.changedSince)} changed since this backup. What is there now stays.` : '',
    p.older ? `${files(p.older)} different here now. Yours ${p.older === 1 ? 'stays as it is, and the version from then stays' : 'stay as they are, and the versions from then stay'} in the backup.` : '',
    p.written ? `${runs(p.written)} left out: ${p.written === 1 ? 'its chronicle is' : 'their chronicles are'} in your Library.` : '',
    p.joined.length ? `Added to what you have: ${some(p.joined)}. The version from before is kept.` : '',
    p.keptOurs.length ? `Where both have their own, yours stays: ${some(p.keptOurs)}.` : '',
    p.closedHere.length ? `Could not be opened to compare, so the backup's version is saved beside them: ${some(p.closedHere)}.` : '',
    p.damagedHere.length ? `Damaged on this computer, so left as it is: ${some(p.damagedHere)}. Put it right first, as the notice at the top of Tomes says. Then bring back a backup from before it was damaged.` : '',
    p.notInBackup.length ? `This backup could not copy these when it was made: ${some(p.notInBackup)}.` : '',
    p.damaged.length ? `Damaged in the backup, and can't be brought back: ${some(p.damaged)}.` : '',
    p.noPlace ? `${files(p.noPlace)} belong in your Output folder. Choose that folder first to bring them back.` : '',
    p.newerApp ? 'It was made by a newer version of Tomes. Update Tomes first if you can.' : '',
  ]
  const nothingToDo = !p.bytesToCopy && !p.closedHere.length && !p.damagedHere.length && !p.damaged.length && !p.noPlace && !p.changedSince && !p.older && !p.written && !p.keptOurs.length && !p.notInBackup.length
  return [nothingToDo ? 'Everything in this backup is already here.' : p.bytesToCopy ? `${formatBytes(p.bytesToCopy)} to copy.` : '', ...lines].filter(Boolean)
}

export function restoreLines(r: RestoreResult): string[] {
  return [
    r.added ? `${files(r.added)} brought back.` : r.keptBoth || r.notBack.length ? '' : r.older || r.written || r.keptOurs.length || r.damagedHere.length ? 'No file was missing here.' : 'Everything was already here.',
    r.keptBoth ? `${files(r.keptBoth)} saved beside your own version.` : '',
    r.older ? `${files(r.older)} different here ${r.older === 1 ? 'was' : 'were'} left as ${r.older === 1 ? 'it is' : 'they are'}.` : '',
    r.written ? `${runs(r.written)} left out: ${r.written === 1 ? 'its chronicle is' : 'their chronicles are'} in your Library.` : '',
    r.keptOurs.length ? `Where both had their own, yours stayed: ${some(r.keptOurs)}.` : '',
    r.damagedHere.length ? `Damaged on this computer, so left as it is: ${some(r.damagedHere)}.` : '',
  ].filter(Boolean)
}
