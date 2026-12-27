import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { CHRONICLE_LIBRARY_EVENT, changeSavedExtras, getChronicle, saveChronicle, updateChronicle, type LibraryChange, type ExtrasChange, type SavedChronicle } from '@/features/library'
import { getRouting } from '@/features/routing'
import { readable } from '@shared/engine/pipeline/readyToShare'
import { hasMore } from '@shared/engine/pipeline/removedEntries'
import { libraryOutputs } from '@shared/engine/pipeline/runState'
import type { RefinementState } from '@shared/engine/pipeline/types'
import type { RefinementActions } from './useRefinementState'
import { DESK } from '@/platform/lib/look'
import { campaignKey } from '@shared/contracts/savedLedgers'
import { pageHeld } from '../lib/pageHold'

type Outputs = ReturnType<typeof libraryOutputs>

/** The outputs that are not as `saved` has them. */
function changedSince(saved: Outputs | null, outputs: Outputs): Partial<Outputs> {
  const isNew = ([key, value]: [string, unknown]) => JSON.stringify(value) !== JSON.stringify(saved?.[key as keyof Outputs])
  return Object.fromEntries(Object.entries(outputs).filter(isNew))
}

export function useChronicleAutoSave({
  state,
  actions,
  stateRef,
  campaign,
  sessionNumber,
  onDeleted,
}: {
  state: RefinementState
  actions: RefinementActions
  stateRef: RefObject<RefinementState>
  campaign: string
  sessionNumber: number
  /** The session on this page was just deleted from the library. */
  onDeleted: (id: string) => void
}): {
  saveNow: () => void
  /** One quote, jest or gore entry removed or brought back. Whether it was. */
  changeExtras: (change: ExtrasChange) => Promise<boolean>
} {
  // Auto-save a finished run to the Saved Chronicles library (server disk
  // store) so it can never be lost to a reload / dev-server restart /
  // browser-cache clear. Saves once on completion, then UPDATEs the same
  // record when extras / condensed are generated afterwards (tracked via
  // state.savedChronicleId). reset() clears savedChronicleId, so the next
  // run gets its own entry and the previous one stays on disk (auto-keep
  // both). Best-effort — a save failure surfaces a toast but never blocks.
  //
  // The chronicle text can also be edited from Saved Chronicles, so the run
  // sends its chronicle only when the run itself changed it since the last
  // save. A run that is already saved when the page loads counts its current
  // text as saved; resending it would write the older run copy over an edit.
  // So with its outputs: the server adds a shorter version to the entry with
  // no page open, and the page comes back without it.
  // The campaign and session go along the same way, when the run was filed
  // under others. A change that arrives during a save is saved after it.
  const chronicleSavingRef = useRef(false)
  const lastSavedChronicleRef = useRef<string | null>(state.savedChronicleId ? state.chronicle : null)
  const lastSavedOutputsRef = useRef(state.savedChronicleId ? libraryOutputs(state) : null)
  /** The library entry these two are about. */
  const knownIdRef = useRef(state.savedChronicleId)
  const lastSavedIdentityRef = useRef({ campaign, sessionNumber })
  const waitingRef = useRef(false)
  const [saveAgain, setSaveAgain] = useState(0)
  const { completePhase3, completePhase4, setIdentity } = actions
  const deletedRef = useRef(onDeleted)
  useEffect(() => {
    deletedRef.current = onDeleted
  })
  /** The session was moved to another campaign, or given another number, from
   *  another page: the chronicle here goes along, and so do its files. */
  const followMove = useCallback(({ id, campaign, sessionNumber }: SavedChronicle) => {
    const filed = lastSavedIdentityRef.current
    const isSame = campaignKey(campaign ?? filed.campaign) === campaignKey(filed.campaign) && (sessionNumber ?? filed.sessionNumber) === filed.sessionNumber
    if (isSame || stateRef.current.savedChronicleId !== id) return
    lastSavedIdentityRef.current = { campaign, sessionNumber }
    setIdentity({ campaign, sessionNumber })
  }, [setIdentity, stateRef])
  /** The lists as the library has them, unless this page's are others than
   *  `were`, from before the library was asked. */
  const takeExtras = useCallback((record: SavedChronicle, were: Outputs['extras']) => {
    const { savedChronicleId, extras } = stateRef.current
    if (savedChronicleId !== record.id || !record.extras || (extras ?? undefined) !== (were ?? undefined) || JSON.stringify(record.extras) === JSON.stringify(extras)) return
    if (lastSavedOutputsRef.current) lastSavedOutputsRef.current = { ...lastSavedOutputsRef.current, extras: record.extras }
    completePhase4(record.extras)
  }, [completePhase4, stateRef])
  useEffect(() => {
    if (state.status !== 'done') return
    if (!state.chronicle.trim()) return
    if (chronicleSavingRef.current) {
      waitingRef.current = true
      return
    }
    chronicleSavingRef.current = true
    // Taken now: by the time a request is answered another run may have the page.
    const outputs = libraryOutputs(stateRef.current)
    const { runPlayed } = stateRef.current
    void (async () => {
      try {
        const existingId = stateRef.current.savedChronicleId
        if (existingId) {
          // The server saved this one, so its text is in the library already.
          if (state.serverRunId && knownIdRef.current !== existingId) {
            lastSavedChronicleRef.current = state.chronicle
            lastSavedOutputsRef.current = outputs
            lastSavedIdentityRef.current = { campaign: state.campaign, sessionNumber: state.sessionNumber }
          }
          knownIdRef.current = existingId
          const chronicleChanged = state.chronicle !== lastSavedChronicleRef.current
          const filedAs = lastSavedIdentityRef.current
          const refiled = filedAs.campaign !== campaign || filedAs.sessionNumber !== sessionNumber
          const saved = await updateChronicle(existingId, {
            ...(refiled ? { campaign, sessionNumber } : {}),
            ...(chronicleChanged ? { chronicle: state.chronicle } : {}),
            ...changedSince(lastSavedOutputsRef.current, outputs),
          })
          lastSavedChronicleRef.current = state.chronicle
          lastSavedOutputsRef.current = outputs
          lastSavedIdentityRef.current = { campaign, sessionNumber }
          if (!refiled) followMove(saved)
          // Another tab or device tells this page nothing of what it removed.
          if (outputs.extras && !hasMore(outputs.extras, saved.extras)) takeExtras(saved, outputs.extras)
        } else {
          let provider: string | undefined
          try {
            provider = (await getRouting()).lastSelectedProvider ?? undefined
          } catch {
            /* metadata only — fine to omit */
          }
          // Only here: after this the user may have corrected the saved copy.
          const saved = await saveChronicle({
            ...runPlayed,
            campaign,
            sessionNumber,
            provider,
            chronicle: state.chronicle,
            ...outputs,
          })
          lastSavedChronicleRef.current = state.chronicle
          lastSavedOutputsRef.current = outputs
          lastSavedIdentityRef.current = { campaign, sessionNumber }
          // Unless another run has taken the page meanwhile. The chronicle's text
          // may have been edited since, so the run is known by its transcript.
          const now = stateRef.current
          if (now.chronicle && !now.savedChronicleId && now.groundedTranscript === state.groundedTranscript) {
            knownIdRef.current = saved.id
            actions.setSavedChronicleId(saved.id)
            toast.success(DESK ? 'Chronicle saved. Find it on the Library page.' : 'Chronicle saved. Find it under Saved Chronicles, lower on this tab.')
          }
        }
      } catch (err) {
        toast.error(`Couldn't auto-save the chronicle to your library: ${(err as Error).message}`)
      } finally {
        chronicleSavingRef.current = false
        if (waitingRef.current) {
          waitingRef.current = false
          setSaveAgain((n) => n + 1)
        }
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status, state.chronicle, state.extras, state.condensed, state.savedFile, state.savedFileMark, campaign, sessionNumber, saveAgain])

  // An edit made in Saved Chronicles to this run's own entry, or a quote
  // removed there, is taken into the run, so the result view, its Markdown export and any later save all
  // carry the edited text. Skipped while a save is in flight: the server copy
  // may be about to change, and the save's own change event re-checks.
  // `actions` is a fresh object every render; the callback inside it is stable.
  useEffect(() => {
    let disposed = false
    /** `all`: the chronicle's text and name as well. */
    async function syncFromLibrary(all: boolean) {
      const id = stateRef.current.savedChronicleId
      const { extras } = stateRef.current
      if (!id || chronicleSavingRef.current) return
      try {
        const record = await getChronicle(id)
        const text = record.chronicle ?? ''
        if (disposed || chronicleSavingRef.current) return
        if (all) followMove(record)
        const isSaved = JSON.stringify(extras ?? undefined) === JSON.stringify(lastSavedOutputsRef.current?.extras)
        // Gone back to, a page may hold lists the library never got.
        if (isSaved && (all || (extras && !hasMore(extras, record.extras)))) takeExtras(record, extras ?? undefined)
        if (!all || !text.trim()) return
        if (text === lastSavedChronicleRef.current || text === stateRef.current.chronicle) return
        lastSavedChronicleRef.current = text
        completePhase3(text)
      } catch {
        // The entry was deleted or the server is unreachable; nothing to take in.
      }
    }
    const onChange = (e: Event) => {
      const deleted = (e as CustomEvent<LibraryChange>).detail?.deleted
      const { savedChronicleId, status } = stateRef.current
      // Left on the page it would still be offered as finished, and every later
      // save of it would fail. Work open on it keeps it here.
      if (deleted && deleted === savedChronicleId && status === 'done' && !pageHeld()) deletedRef.current(deleted)
      else void syncFromLibrary(true)
    }
    // Another tab or device tells this one nothing. On opening, the save above
    // reads what was removed there.
    const onBack = () => {
      if (stateRef.current.extras) void syncFromLibrary(false)
    }
    window.addEventListener('focus', onBack)
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, onChange)
    return () => {
      disposed = true
      window.removeEventListener('focus', onBack)
      window.removeEventListener(CHRONICLE_LIBRARY_EVENT, onChange)
    }
  }, [completePhase3, followMove, stateRef, takeExtras])

  const changeExtras = async (change: ExtrasChange) => {
    const { savedChronicleId: id, extras: was } = stateRef.current
    const onPage = () => {
      const { extras } = readable(stateRef.current)
      if (extras) completePhase4(change(extras))
      return !!extras
    }
    // The saved copy may have lost an entry on another page, so it goes first,
    // unless this page has something newer that is still to be saved.
    if (!id || JSON.stringify(was) !== JSON.stringify(lastSavedOutputsRef.current?.extras)) return onPage()
    const saved = await changeSavedExtras(id, change)
    const { savedChronicleId, extras } = stateRef.current
    if (!saved || savedChronicleId !== id || !extras) return !!saved
    // Something the library never got, or that came while it was asked.
    if (hasMore(extras, saved.extras)) return onPage()
    takeExtras(saved, extras)
    return !!saved
  }

  return { saveNow: () => setSaveAgain((n) => n + 1), changeExtras }
}
