// Where an install that keeps everything inside Docker stands with its second
// copy, in the few words Home and Settings have room for.

import { useEffect, useState } from 'react'
import type { BackupStatus } from '@shared/contracts/backup'
import { formatAgo } from '@/platform/lib/relativeTime'
import { getBackupStatus } from './backup'

export interface KeptIn {
  text: string
  tone: 'good' | 'warn' | 'off'
  /** What to do about it, when something has to be done. */
  ask: string | null
}

export function keptIn({ inside, on, problem, overdue, lastFinishedAt }: BackupStatus): KeptIn | null {
  if (!inside) return null
  if (!inside.copyFolder)
    return inside.copyFolderBefore
      ? { text: 'Docker, copying stopped', tone: 'warn', ask: 'Tomes was started without the folder for your second copy. Name it again' }
      : { text: 'Only in Docker', tone: 'warn', ask: 'Your work is only inside Docker. Keep a second copy in a folder' }
  if (on && problem) return { text: 'Docker, copying stopped', tone: 'warn', ask: 'Your second copy stopped. See why' }
  if (overdue) return { text: 'Docker, copy overdue', tone: 'warn', ask: 'Your second copy is overdue. See why' }
  return lastFinishedAt
    ? { text: `Docker, copied ${formatAgo(lastFinishedAt)}`, tone: 'good', ask: null }
    : { text: 'Docker, first copy to come', tone: 'off', ask: null }
}

const ASK_EVERY_MS = 60_000

/** Null while it isn't known, and where work is saved into a folder. */
export function useKeptIn(): KeptIn | null {
  const [kept, setKept] = useState<KeptIn | null>(null)
  useEffect(() => {
    let gone = false
    const read = () => void getBackupStatus().then((status) => !gone && setKept(keptIn(status)), () => {})
    read()
    const timer = setInterval(read, ASK_EVERY_MS)
    return () => {
      gone = true
      clearInterval(timer)
    }
  }, [])
  return kept
}
