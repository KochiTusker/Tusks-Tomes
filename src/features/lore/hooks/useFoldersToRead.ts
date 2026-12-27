// Which folders of the notes are read: the ticks as they stand, changed or not,
// until they are saved.

import { useEffect, useState } from 'react'
import { cardShown, choicesOf, type FoldersToChoose } from '@shared/contracts/folderChoices'
import { loreCampaign } from '@shared/engine/lore/loreCampaign'
import { apiJson } from '@shared/engine/platform/apiClient'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'

const URL = '/api/input-folder/folders'

/** `seen` changes whenever the notes may have; `onSaved` when what is read has. */
export function useFoldersToRead(seen: string, onSaved: () => Promise<void>) {
  const [tree, setTree] = useState<FoldersToChoose | null>(null)
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null)

  useEffect(() => {
    let gone = false
    apiJson<FoldersToChoose>(URL, { errorMode: 'json' }).then(
      (found) => !gone && setTree(found),
      () => {}, // the card's own notices say when the folder can't be read
    )
    return () => void (gone = true)
  }, [seen])

  const rows = (tree?.folders ?? []).map((row) => ({ ...row, read: ticks[row.path] ?? row.read }))
  const unsaved = !!tree?.folders.some((row) => (ticks[row.path] ?? row.read) !== row.read)
  useAskBeforeLeaving(unsaved)

  /** `take`: folders kept out for want of a choice, to be read after all. */
  const save = async (take: readonly string[] = []) => {
    if (!tree) return
    const chosen = rows.map((row) => (take.includes(row.path) ? { ...row, read: true } : row))
    setSaving(true)
    setSaid(null)
    try {
      setTree(await apiJson<FoldersToChoose>(URL, { method: 'POST', body: { ...choicesOf(chosen), ...cardShown(tree), campaign: loreCampaign() }, errorMode: 'json' }))
      setTicks({})
      await onSaved()
      setSaid({ text: 'Saved. Tomes uses only the ticked folders from now on.', error: false })
    } catch (err) {
      setSaid({ text: (err as Error).message, error: true })
    } finally {
      setSaving(false)
    }
  }

  return {
    rows,
    loose: tree?.loose ?? 0,
    unsure: tree?.unsure,
    unsaved,
    saving,
    said,
    tick: (path: string, read: boolean) => {
      setSaid(null)
      setTicks((now) => ({ ...now, [path]: read }))
    },
    undo: () => setTicks({}),
    save,
  }
}
