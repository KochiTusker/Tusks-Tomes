// Shown on every tab while a file of the user's cannot be used: settings on
// standard values, a spending limit silently not in force, AI choices that stop
// a run, a speaker list that will not load. None of it waits for a visit to the
// screen that owns the file.

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { apiJson } from '@shared/engine/platform/apiClient'
import { Button } from '@/platform/ui/button'
import { emitSettingsReplaced, SETTINGS_CHANGED_EVENT } from '@/platform/lib/appEvents'
import { placeName } from '@/platform/lib/look'
import {
  SAVED_FILES,
  type SavedFileId,
  type SavedFileNotice,
  type SavedFileProblem,
  type SavedFilesStatus,
} from '../../../../shared/contracts/savedFileProblem'

type Words = { title: string; body: string }

const START_FRESH =
  'Put back a good copy of the file, or start fresh: your old file is kept beside the new one, ' +
  'with .damaged and the date on the end of its name.'

/** What a damaged file means meanwhile, and the way out. */
const DAMAGED: Record<SavedFileId, () => string> = {
  settings: () =>
    'It is using the standard settings for now, with no spending limit on runs. Open Settings and choose yours ' +
    `again, starting with the spending limit in ${placeName('spendingLimit')}. Your old file is not deleted: when you change ` +
    'a setting, Tomes keeps a copy of it beside the new one, named settings.json.damaged and the date.',
  keys: () =>
    'This also happens when the file comes from another computer or user account. Paste your keys again in Settings: ' +
    'your old file is kept beside the new one.',
  routing: () => `No chronicle can start until this is put right. ${START_FRESH}`,
  profiles: () => `Your choice of models can't be used until this is put right. ${START_FRESH}`,
  speakers: () => `Your speakers can't be shown or changed until this is put right. ${START_FRESH}`,
  glossary: () => `Your glossary can't be shown or changed until this is put right. ${START_FRESH}`,
  inputFolder: () =>
    "It is reading the Output folder's documents instead of the folder you chose. Choose your Input folder again. " +
    'The folders you left out stay left out. Your old file is kept beside the new one.',
  folderChoices: () =>
    'No folder of your notes is read until you say which ones again: open the Campaign page, untick the folders to leave ' +
    'out under Folders to read, and press Save folders. Your old file is kept beside the new one.',
  campaigns: () =>
    'Every saved session is still there. Tomes is working from its own copy of the list, or from the sessions themselves, ' +
    'and keeps your old file beside the new one the next time the list changes.',
}

const UNREADABLE_MEANWHILE: Partial<Record<SavedFileId, string>> = {
  settings: 'It is using the standard settings for now, with no spending limit on runs. ',
  routing: 'No chronicle can start until it opens. ',
  inputFolder: "It is reading the Output folder's documents instead of the folder you chose. ",
  folderChoices: 'No folder of your notes is read until it opens. ',
}

function words(id: SavedFileId, problem: SavedFileProblem): Words {
  const { what, file } = SAVED_FILES[id]
  if (problem === 'damaged') {
    return { title: `Tomes couldn't read your saved ${what}: the file is damaged (${file})`, body: DAMAGED[id]() }
  }
  return {
    title: `Tomes can't open your saved ${what} right now (${file})`,
    body:
      `${UNREADABLE_MEANWHILE[id] ?? ''}Your file has not been touched, and it cannot be changed until it opens. ` +
      'Another program may be holding it, or Tomes may not have permission to read it. ' +
      'Close other programs, then reload this page.',
  }
}

/** `screen` is whatever is showing now: moving to another one looks again. */
export function SavedFilesNotice({ screen }: { screen: string }) {
  const [problems, setProblems] = useState<SavedFileNotice[]>([])
  const settingsWere = useRef<boolean | null>(null)

  const look = useCallback(() => {
    apiJson<SavedFilesStatus>('/api/saved-files', { errorMode: 'json' })
      .then((body) => {
        const found = body.problems ?? []
        const settings = found.some((p) => p.id === 'settings')
        if (settings && settingsWere.current === false) emitSettingsReplaced()
        settingsWere.current = settings
        setProblems(found)
      })
      .catch(() => undefined) // a server that does not answer says so elsewhere
  }, [])

  useEffect(() => {
    window.addEventListener(SETTINGS_CHANGED_EVENT, look)
    window.addEventListener('focus', look)
    return () => {
      window.removeEventListener(SETTINGS_CHANGED_EVENT, look)
      window.removeEventListener('focus', look)
    }
  }, [look])

  useEffect(look, [look, screen])

  async function startFresh(id: SavedFileId) {
    if (!window.confirm('Tomes reloads the page to do this, which stops a chronicle that is running in it. Carry on?')) return
    try {
      await apiJson(`/api/saved-files/${id}/reset`, { method: 'POST', errorMode: 'json' })
      // Screens read these files once, when they first need them.
      window.location.reload()
    } catch (err) {
      toast.error((err as Error).message)
      look()
    }
  }

  return (
    <>
      {problems.map(({ id, problem }) => {
        const { title, body } = words(id, problem)
        return (
          <div key={id} role="alert" className="flex items-start gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-500" />
            <div className="space-y-1">
              <p className="font-medium">{title}</p>
              <p className="text-muted-foreground">{body}</p>
              {problem === 'damaged' && SAVED_FILES[id].resettable && (
                <Button variant="secondary" size="sm" onClick={() => void startFresh(id)}>
                  Keep the old file and start fresh
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
}
