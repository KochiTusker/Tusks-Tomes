// Beside starting a chronicle: said only when the notes it would use are not
// the notes as they are now. A folder read in place is read afresh by every
// chronicle, so its changes need no word here.

import type { ReactNode } from 'react'
import { changesText } from '@shared/contracts/notesChanges'
import { DESK, placeName } from '@/platform/lib/look'
import { useNotesFolder } from '../hooks/useNotesFolder'

/** `noLore` is what to say with no lore at all, unless the folder that went is
 *  the reason. */
export function NotesFolderNotice({ noLore }: { noLore?: ReactNode }) {
  const { news } = useNotesFolder()
  const page = `${DESK ? 'on' : 'in'} the ${placeName('folders')}`
  const changed = news.copied && news.changes ? changesText(news.changes) : null
  if (news.gone && !news.copied) {
    return (
      <span className="block text-xs text-amber-600" role="status">
        Tomes can't find your notes folder, so a chronicle started now may be written without those notes. Show Tomes
        where it is {page}.
      </span>
    )
  }
  if (!changed || news.gone) return <>{noLore}</>
  return (
    <>
      {noLore}
      <span className="block text-xs text-amber-600" role="status">
        Your notes have changed since Tomes last read them: {changed}. Press Refresh {page} to use them as they are now.
      </span>
    </>
  )
}
