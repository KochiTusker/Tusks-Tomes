// Taking one quote, jest or gore entry out of a session, and putting it back.

import { toast } from 'sonner'
import { getChronicle, updateChronicle, type SavedChronicle } from './chronicleLibrary'
import { bringBack, removeEntry, removedFrom } from '@shared/engine/pipeline/removedEntries'
import { readable } from '@shared/engine/pipeline/readyToShare'
import type { ExtrasCategory, ExtrasOutput, RemovedEntry } from '@shared/engine/pipeline/types'

export type ExtrasChange = (extras: ExtrasOutput) => ExtrasOutput

/** One after another, each from what is saved by then: two pressed quickly, or
 *  on two pages, are both kept. The session as saved, or null when it wasn't. */
let lastChange: Promise<unknown> = Promise.resolve()
export function changeSavedExtras(id: string, change: ExtrasChange): Promise<SavedChronicle | null> {
  const saving = lastChange.then(async () => {
    try {
      const record = await getChronicle(id)
      const { extras } = readable(record)
      const next = extras && change(extras)
      return next === extras || !next ? record : await updateChronicle(id, { extras: next })
    } catch (err) {
      toast.error(`Couldn't save the change: ${(err as Error).message}`)
      return null
    }
  })
  lastChange = saving
  return saving
}

/** The session's own record, which what the page shows can have names left out
 *  of, and how a change to it is saved. */
export interface OwnExtras {
  kept: ExtrasOutput | null | undefined
  save: (change: ExtrasChange) => Promise<boolean>
}

export interface Removing {
  /** `index`: its place in that list, as the page shows it. */
  remove: (list: ExtrasCategory, index: number) => void
  /** `index`: its place among the removed ones. */
  back: (index: number) => void
}

/** `kept` is the session's own record: what the page shows can have names left
 *  out. `save` answers whether the change was saved, once it was. By then the
 *  session may have changed, so an entry is known by what it says. */
export function removing(kept: ExtrasOutput | null | undefined, save: (change: ExtrasChange) => boolean | Promise<boolean>): Removing | undefined {
  const { extras } = readable({ extras: kept })
  if (!extras) return undefined
  const putBack = async (gone: RemovedEntry) => {
    let isBack = false
    const saved = await save((e) => {
      const next = bringBack(e, gone)
      isBack = next !== e
      return next
    })
    if (saved && isBack) toast.success('It is back.', { id: 'removed-entry' })
  }
  return {
    remove: async (list, index) => {
      const said = JSON.stringify(extras[list][index])
      let gone: RemovedEntry | undefined
      const saved = await save((e) => {
        const next = removeEntry(e, list, e[list].findIndex((x) => JSON.stringify(x) === said), new Date().toISOString())
        gone = next === e ? undefined : removedFrom(next).at(-1)
        return next
      })
      // The last one takes the place of the message before it.
      if (saved && gone) toast.success('Removed.', { id: 'removed-entry', duration: 10_000, action: { label: 'Undo', onClick: () => void putBack(gone!) } })
    },
    back: (index) => void putBack(removedFrom(extras)[index]),
  }
}
