// The notes folder as it is now: where it is, when it was read, and what
// changed in it since. Looked at when a page that shows it opens and when the
// user comes back to the window, never watched in between.
//
// The server sees a folder it reads in place. One the browser reads for Tomes
// only the browser can look at, and only while it still has permission.

import { useCallback, useEffect, useRef, useState } from 'react'
import type { NotesChanges } from '@shared/contracts/notesChanges'
import { followInputFolder, NOTES_FOLDER_EVENT } from './useLoreDocuments'
import { lookAtFolder, type FolderLook } from '../lib/browserFolder'
import { getInputFolder, type InputFolderStatus } from '../lib/inputFolder'

/** How often to ask again while the folder is being listed. */
const COUNT_POLL_MS = 3000
/** Coming back to the window sooner than this looks at nothing again. */
const LOOK_AGAIN_MS = 15_000

type NotesNews = {
  /** The folder can't be found. */
  gone: boolean
  /** Tomes has a copy of the notes, which it goes on reading. */
  copied: boolean
  changes: NotesChanges | null
  /** Why the browser could not look at the folder by itself. */
  needs: 'ask' | 'choose' | null
}

function notesNews(input: InputFolderStatus | null, look: FolderLook | null): NotesNews {
  if (!input?.set) return { gone: false, copied: false, changes: null, needs: null }
  // Missing for a copy: Tomes' own copy is not there any more.
  if (!input.browserCopy || input.missing) return { gone: input.missing, copied: false, changes: input.changes, needs: null }
  return {
    gone: look?.state === 'gone',
    copied: true,
    changes: look?.state === 'read' ? look.changes : null,
    needs: look?.state === 'ask' || look?.state === 'choose' ? look.state : null,
  }
}

export function useNotesFolder() {
  const [input, setInput] = useState<InputFolderStatus | null>(null)
  const [look, setLook] = useState<FolderLook | null>(null)
  const [error, setError] = useState<string | null>(null)
  const lookedAt = useRef(0)
  /** Moves with each look, so one that began before a change is not shown. */
  const turn = useRef(0)

  /** Show a status just answered, and forget what was seen before it. */
  const show = useCallback((status: InputFolderStatus, seen: FolderLook | null = null) => {
    turn.current++
    setInput(status)
    setLook(seen)
    window.dispatchEvent(new CustomEvent(NOTES_FOLDER_EVENT, { detail: turn }))
  }, [])

  const load = useCallback(async () => {
    const mine = ++turn.current
    lookedAt.current = Date.now()
    try {
      const status = await getInputFolder()
      if (mine !== turn.current) return
      setInput(status)
      setError(null)
      if (status.set) followInputFolder(status.missing)
      if (!status.set || !status.browserCopy) return setLook(null)
      const seen = await lookAtFolder(status.name).catch(() => null)
      if (mine === turn.current) setLook(seen)
    } catch (err) {
      if (mine === turn.current) setError((err as Error).message)
    }
  }, [])

  useEffect(() => {
    void load()
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - lookedAt.current > LOOK_AGAIN_MS) void load()
    }
    const readElsewhere = (e: Event) => {
      if ((e as CustomEvent).detail !== turn) void load()
    }
    window.addEventListener(NOTES_FOLDER_EVENT, readElsewhere)
    document.addEventListener('visibilitychange', back)
    window.addEventListener('focus', back)
    return () => {
      turn.current++
      window.removeEventListener(NOTES_FOLDER_EVENT, readElsewhere)
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('focus', back)
    }
  }, [load])

  // A big folder on a slow mount is still being listed: the folder shows
  // straight away, and its count and changes follow.
  const counting = input?.counting === true
  useEffect(() => {
    if (!counting) return
    const mine = turn.current
    const timer = setTimeout(() => {
      getInputFolder(true).then(
        (next) => {
          if (mine !== turn.current) return
          setInput(next)
          if (next.set) followInputFolder(next.missing)
        },
        () => { /* the next look or Refresh asks again */ },
      )
    }, COUNT_POLL_MS)
    return () => clearTimeout(timer)
  }, [counting, input])

  return { input, error, news: notesNews(input, look), show, load }
}
