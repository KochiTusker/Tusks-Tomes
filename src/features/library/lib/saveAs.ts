// A saved session as a file on the user's computer, and as text to paste.

import { toast } from 'sonner'
import { downloadChronicleDocx, fileBase } from './exportDocx'
import { getSessionNote, type SavedChronicle } from './chronicleLibrary'
import { buildMarkdown } from '@shared/engine/pipeline/chronicleMarkdown'
import { quoteSetsWhole } from '@shared/engine/pipeline/mainQuotes'
import { asTold } from '@shared/engine/pipeline/quoteChoices'
import { written } from './exportMarkdown'

/** What a file of a session is made from. */
type Saved = Pick<SavedChronicle, 'campaign' | 'sessionNumber' | 'chronicle' | 'extras' | 'condensed'>

function download(name: string, text: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  a.download = name
  a.click()
  URL.revokeObjectURL(a.href)
}

export const saveMarkdown = (c: Saved): void => download(`${fileBase(c)}.md`, buildMarkdown(written(c)))

/** The note Tomes keeps of a saved session. `whole` has the full chronicle
 *  where a short version would stand for it. */
export async function saveNote(id: string, whole = false): Promise<void> {
  // Finding links in a large vault takes a while.
  const wait = toast.loading('Making the note…')
  try {
    const { name, text } = await getSessionNote(id, whole)
    download(name, text)
  } catch (err) {
    toast.error(`The note could not be made: ${(err as Error).message}`)
  } finally {
    toast.dismiss(wait)
  }
}

/** The ways to save a session's note, for a menu. */
export const noteActions = (id: string, hasShort: boolean) => [
  { label: 'Save as an Obsidian note', note: 'Ready to put in your vault, with links to your notes.', onPress: () => void saveNote(id) },
  ...(hasShort ? [{ label: 'Save the full chronicle as an Obsidian note', onPress: () => void saveNote(id, true) }] : []),
]

/** `full` is everything that was made; `condensed` leaves the chronicle out. */
export const saveWord = (c: Saved, mode: 'full' | 'condensed'): void =>
  void downloadChronicleDocx({ ...written(c), mode }).catch((err: Error) => toast.error(`Download failed: ${err.message}`))

/** What the user removed or left out is in no file: that is only kept in the
 *  library, like how a quote was before they changed it. */
export function saveData(c: Saved, part: 'extras' | 'condensed'): void {
  const { removed: _, chosen, ...extras } = c.extras ?? {}
  const kept = part === 'extras' && c.extras ? { ...extras, quotes: (chosen ? quoteSetsWhole(c.extras).main : c.extras.quotes).map(asTold) } : c[part]
  download(`${fileBase(c)}-${part}.json`, JSON.stringify(kept, null, 2))
}

export const saveTranscript = (c: SavedChronicle): void => download(`${fileBase(c)}-transcript.txt`, c.groundedTranscript ?? '')

/** True once it is on the clipboard. */
export const copyText = (text: string): Promise<boolean> =>
  // A page opened over plain http from another computer has no clipboard at all.
  Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(
    () => {
      toast.success('Copied.')
      return true
    },
    () => {
      toast.error("Couldn't copy. Select the text instead.")
      return false
    },
  )
