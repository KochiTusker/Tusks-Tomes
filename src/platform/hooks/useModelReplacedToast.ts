// Says which model answered when the one a step is set to is no longer
// offered. The engine raises it for any AI call; a run on the server keeps it
// for the page that opens the run, which says it here too.

import { useEffect } from 'react'
import { toast } from 'sonner'
import type { ModelReplaced } from '@shared/engine/platform/runEvents'
import { MODEL_REPLACED_EVENT } from '@/platform/lib/appEvents'

export const modelReplacedWords = ({ from, to }: ModelReplaced): string =>
  `${from} is no longer offered, so ${to} answered instead. Your choice is unchanged. To pick another, open Plan & routing.`

export function sayModelReplaced(replaced: ModelReplaced): void {
  toast.warning(
    modelReplacedWords(replaced),
    // One message for each model, however many steps used it, until it is closed.
    { id: `model-replaced-${replaced.from}`, duration: Infinity },
  )
}

export function useModelReplacedToast(): void {
  useEffect(() => {
    const onReplaced = (e: Event) => sayModelReplaced((e as CustomEvent<ModelReplaced>).detail)
    window.addEventListener(MODEL_REPLACED_EVENT, onReplaced)
    return () => window.removeEventListener(MODEL_REPLACED_EVENT, onReplaced)
  }, [])
}
