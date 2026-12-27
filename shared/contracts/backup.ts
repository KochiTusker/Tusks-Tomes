// Backup and restore, as the server answers about it (server/features/backup/).
// Tusk's Vault has the same shapes.

import type { KeptInside } from './keptInside.js'

/** Why a backup or a restore stopped. Each has one plain sentence, which
 *  travels with it as `message`; a screen switches on the code. */
export type BackupProblemCode =
  /** No folder has been picked to back up into. */
  | 'no-folder'
  /** The folder isn't there, or doesn't answer. Nothing was written. */
  | 'unreachable'
  /** Nothing in the folder says it ever held a backup, though one was made
   *  there: a missing drive looks like an empty folder. Needs `newFolder`. */
  | 'unmarked-folder'
  /** The folder there now is not the one used before. Needs `newFolder`. */
  | 'other-folder'
  /** Another computer's backup is already here. Needs `join`. */
  | 'other-backup'
  /** Much of what was backed up last time has gone, or its folder isn't in use. Needs `manyGone`. */
  | 'many-gone'
  | 'disk-full'
  /** Some files could not be read or copied; `files` names them. With a `backup`
   *  beside it, everything else is in that backup. */
  | 'incomplete'
  /** Written by a newer version of the app. */
  | 'newer-version'
  /** What the preview described has changed since. */
  | 'preview-changed'
  | 'no-backup'
  | 'busy'
  | 'stopped'
  | 'failed'

export interface BackupProblem {
  code: BackupProblemCode
  message: string
  /** Some of the files it is about, and how many there are. */
  files?: string[]
  fileCount?: number
}

export interface BackupResult {
  /** Files copied for the first time, and newer versions of files already there. */
  added: number
  replaced: number
  /** Everything the backup holds of what is in the app now. */
  files: number
  bytes: number
  /** No longer in the app, and still in the backup folder. */
  removedInApp: number
  finishedAt: string
}

/** What the person has already said yes to. */
export interface BackupConsent {
  /** Share the folder with the other computer's backup. */
  join?: boolean
  /** Carry on although much has gone from the app. */
  manyGone?: boolean
  /** Use the folder that is there now in place of the one used before. */
  newFolder?: boolean
}

/** Slow work, one at a time. It is started by a request and followed through
 *  the status, so closing the page doesn't stop it. */
export type BackupJob = 'backup' | 'preview' | 'restore'

export interface BackupOutcome {
  job: BackupJob
  backup?: BackupResult
  preview?: RestorePreview
  restore?: RestoreResult
  problem?: BackupProblem
}

export interface BackupStatus {
  /** Everything is kept in the app's own storage; null when it saves into a folder. */
  inside: KeptInside | null
  /** False until the first "Back up now". */
  on: boolean
  running: BackupJob | null
  progress: { done: number; total: number } | null
  /** How the last thing the person asked for ended; the next one replaces it. */
  outcome: BackupOutcome | null
  /** Last time everything was found to be in the backup. */
  lastFinishedAt: string | null
  overdue: boolean
  /** The backup sits in the folder finished work is saved to. */
  sameFolder: boolean
  problem: BackupProblem | null
  /** What a backup never holds, in words for a screen. */
  leftOut: string[]
}

/** One finished backup that can be restored. */
export interface BackupPoint {
  /** Which copy: the picked folder, or the spare copy the app keeps itself. */
  place: string
  record: string
  createdAt: string
  appVersion: string
  /** Tells the computers sharing a folder apart. No name: in Docker every
   *  computer has the same one. */
  computer: string
  thisComputer: boolean
  /** With two computers in one folder, each has a newest backup of its own, and
   *  bringing everything back means one from each. */
  newestOfItsComputer: boolean
  files: number
  bytes: number
}

export interface RestorePreview {
  point: Omit<BackupPoint, 'newestOfItsComputer'>
  /** Send it back to restore exactly what was shown. */
  token: string
  /** To bring back: files missing here, and those the backup adds to. */
  new: number
  same: number
  /** Different here: both versions are kept. */
  different: number
  /** Changed in the folder the app saves into since this backup, and the older
   *  version wasn't kept: what is there now stays. */
  changedSince: number
  /** Names, voices and settings the backup adds to; the version that was here
   *  is kept. Each as said in the middle of a sentence. */
  joined: string[]
  /** Of those, or of ones left as they are: where both had a version of their
   *  own of something, this computer's stays and the backup keeps the other. */
  keptOurs: string[]
  /** Removed in the app before this backup; brought back only if asked. */
  removedInApp: number
  /** It was asked for with those. */
  includeRemoved: boolean
  /** Saved chronicles, and their notes, whose version here came after this backup's, and runs that
   *  are gone because their chronicle was written. Both stay in the backup and
   *  come back only if asked. */
  older: number
  written: number
  includeOlder: boolean
  /** Files that belong in a folder not in use here. The restore stops until one
   *  is picked, or `acceptMissing` says to bring back the rest. */
  noPlace: number
  /** Here, but they would not open, so they couldn't be compared. They stay as
   *  they are and the backup's version is saved beside them. */
  closedHere: string[]
  /** Damaged on this computer and left as they are, with the app's own notice
   *  saying how to put them right. */
  damagedHere: string[]
  /** What that backup could not copy when it was made. */
  notInBackup: string[]
  /** In the record, with no good copy left in the backup. */
  damaged: string[]
  bytesToCopy: number
  /** The backup was made by a newer version of the app. */
  newerApp: boolean
}

export interface RestoreResult {
  added: number
  same: number
  /** Both as in the preview. */
  older: number
  written: number
  keptBoth: number
  /** Both as in the preview. */
  keptOurs: string[]
  damagedHere: string[]
  /** Not brought back: no good copy, no place for them here, or a folder that
   *  took no file. */
  notBack: string[]
  /** Of those, where this computer has a version of its own, so the backup's
   *  could not be saved beside it. */
  stillDifferent: string[]
  finishedAt: string
}
