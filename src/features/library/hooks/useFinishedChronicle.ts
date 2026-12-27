// What the page of a finished chronicle does, however it is drawn: the text
// file that follows every change, the restore, an open edit, and sending the
// chronicle on to Vault or to Tusk's Lore.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { askBeforeLeaving, useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import { DESK } from '@/platform/lib/look'
import {
  buildKbConcat,
  hasCondensedVersion,
  runChronicleRestore,
  runExtrasRestore,
  unknownNamesInRecap,
  type CondenseOutput,
  type ExtrasOutput,
  type FallbackRecord,
  type RefusalRecord,
  type RepairTarget,
} from '@/features/pipeline'
import { stopForOtherCampaign } from '@/features/campaigns'
import { getLoreStatus, saveChronicleToLore, useLoreDocuments, usePairedVault, type LoreStatus } from '@/features/lore'
import type { Played } from '@shared/contracts/playedSession'
import type { ExtrasChange } from '../lib/removing'
import { buildMarkdown } from '@shared/engine/pipeline/chronicleMarkdown'
import { sendToVault } from '../lib/sendToVault'
import { useReadyToShare } from './useReadyToShare'

export type FinishedChronicleProps = {
  campaign: string
  sessionNumber: number
  /** The campaign and session typed at the top of the page. When they name
   *  another session than this one, a button files the chronicle under them;
   *  nothing is filed again just because they changed. */
  pageIdentity?: { campaign: string; sessionNumber: number }
  onRefile?: (to: { campaign: string; sessionNumber: number }) => void
  /** It was written elsewhere and is only shown here, so its text file is
   *  written without a word. */
  opened?: boolean
  /** When it was played, if anybody has said. */
  played?: Played
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
  /** Which of the two Phase 6 is writing. Disables both their buttons. */
  condensing?: 'condensed' | 'quickRecap' | null
  /** Trigger Phase 6. Provided by the parent (RefinementTool). If undefined the button is hidden. */
  onCondense?: () => void
  /** Write (or rewrite) the quick recap from this chronicle. */
  onQuickRecap?: () => void
  /** True while Phase 4 is running. Disables the Generate-extras button. */
  generatingExtras?: boolean
  /** Trigger Phase 4 after the fact. Provided by the parent when the user
   *  opted out of extras at run start and wants them now. Button hidden
   *  when this is undefined OR when `extras` is already populated. */
  onGenerateExtras?: () => void
  onReset: () => void
  /** Its entry in the library, once it has one. */
  savedId?: string
  /** Something else that goes with it, below what can be added. */
  offer?: ReactNode
  /** The library has no copy of this, so clearing it asks first. */
  unsaved?: boolean
  /** Called while an edit or a restore is open here, to keep this chronicle on
   *  the page; what it gives back lets it go. */
  holdPage?: () => () => void
  // ── Explicit-content failsafe (Claude Code) ──────────────────────────
  /** The grounded transcript — the unsanitised source the restore pass
   *  reconciles the chronicle against. Restore is unavailable without it. */
  groundedTranscript?: string
  /** True when the failsafe is enabled AND a Gemini key is configured.
   *  Gates the optional "Deep restore" (whole-transcript) affordance. */
  restoreEligible?: boolean
  /** Per-chunk refusals the failsafe repaired this run — drives the review
   *  modal where the user grounds the substituted wording. */
  fallbacks?: FallbackRecord[]
  /** About how many lines the corrected transcript seems to be missing. */
  missingLines?: number
  /** Apply an edited replacement back into the chronicle. Returns ok=false
   *  with a reason when the passage can't be located. */
  onApplyFallbackEdit?: (index: number, edited: string) => { ok: boolean; reason?: string }
  /** Persisted, repairable manifest of parts an AI refused or cut short. Drives
   *  the Review & Repair panel. */
  refusals?: RefusalRecord[]
  /** Re-process ONE refused chunk on the chosen AI and apply the
   *  result back into the run + library. Returns ok=false with a human reason
   *  (missing key, still-refused, non-JSON) so the panel never silently
   *  no-ops. Provided by RefinementTool (which holds the repair context). */
  onRepairRefusal?: (
    rec: RefusalRecord,
    opts: { target: RepairTarget },
  ) => Promise<{ ok: boolean; reason?: string; onlyThisPart?: boolean }>
  /** Apply a restored chronicle (and optionally re-extracted extras) back
   *  into the run state + library. */
  onChronicleRestored?: (chronicle: string, extras: ExtrasOutput | null) => void
  /** Changes the run's own quotes, jests and gore: one removed or brought back. */
  onChangeExtras?: (change: ExtrasChange) => Promise<boolean>
  /** Optional filename discriminator for the on-disk markdown auto-save. When
   *  set (e.g. a reforge / iteration copy), the auto-save writes its OWN file
   *  rather than overwriting the canonical Session-N export, so every copy is
   *  retained on disk until the user deletes it. */
  autoSaveVariant?: string
  /** The file this chronicle's last auto-save wrote, which the next one may
   *  write over, and where to keep it across a reload. */
  savedFile?: string
  /** The mark that save answered with (`savedFileMark` in the run's state). */
  savedFileMark?: string
  onSavedFile?: (path: string, chronicle: string, mark?: string) => void
}

const GIVE_A_NAME = DESK
  ? 'Press Change its name, under More'
  : 'Type one at the top of the page, then press “File as”'

export type FinishedChronicle = ReturnType<typeof useFinishedChronicle>

export function useFinishedChronicle(props: FinishedChronicleProps) {
  // The restore path re-extracts extras from scratch, so it needs the same
  // canonical names the original run was held to — otherwise a salvage silently
  // regresses the spelling the rest of the pipeline got right.
  const { documents: loreDocs } = useLoreDocuments()
  const {
    campaign,
    sessionNumber,
    chronicle,
    holdPage,
    groundedTranscript,
    restoreEligible,
    onChronicleRestored,
    refusals,
    autoSaveVariant,
    pageIdentity,
    onRefile,
    savedFile,
    savedFileMark,
    onSavedFile,
    opened,
  } = props

  // `chronicle` is the run's own text, which an edit or a restore starts from.
  // What is shown, saved to a file or copied is `shared`.
  const { shared, settled } = useReadyToShare(props, groundedTranscript)
  const { condensed } = shared
  const condensedVersion = hasCondensedVersion(condensed) ? condensed : null
  const quickRecap = condensed?.quickRecap
  const unknownNames = useMemo(
    () => (quickRecap ? unknownNamesInRecap(chronicle, quickRecap) : []),
    [chronicle, quickRecap],
  )

  const [editing, setOpen] = useState(false)
  /** What is typed in the open edit, for a page that shows another part and
   *  comes back. */
  const draft = useRef<string | null>(null)
  const setEditing = (open: boolean) => {
    draft.current = null
    setOpen(open)
  }
  useEffect(
    () => (editing ? askBeforeLeaving(() => draft.current !== null && draft.current !== chronicle) : undefined),
    [editing, chronicle],
  )
  const [fallbackModalOpen, setFallbackModalOpen] = useState(false)
  const [repairModalOpen, setRepairModalOpen] = useState(false)
  const unrepairedRefusals = (refusals ?? []).filter((r) => !r.repaired)

  // Explicit-content restore (failsafe). Runs the Gemini reconciliation, then
  // shows the result for review — Replace / Discard — rather than silently
  // overwriting (also surfaces it if a very long chronicle came back
  // truncated past the output cap).
  const [restoreRunning, setRestoreRunning] = useState(false)
  const [restorePreview, setRestorePreview] = useState<{
    chronicle: string
    extras: ExtrasOutput | null
  } | null>(null)
  const workOpen = editing || restoreRunning || restorePreview !== null
  useEffect(() => (workOpen ? holdPage?.() : undefined), [workOpen, holdPage])
  // Written by the page and paid for, and nowhere else until it is taken.
  useAskBeforeLeaving(restoreRunning || restorePreview !== null)
  const canRestore = Boolean(
    restoreEligible && onChronicleRestored && groundedTranscript?.trim() && chronicle.trim(),
  )

  async function runRestore() {
    if (!groundedTranscript?.trim()) {
      toast.error('Restore needs the grounded transcript from this run.')
      return
    }
    if (stopForOtherCampaign(campaign)) return
    setRestoreRunning(true)
    try {
      const restored = await runChronicleRestore({ groundedTranscript, chronicle })
      if (!restored.trim()) throw new Error('Gemini returned an empty restore.')
      // Re-extract extras too (best-effort — chronicle is the main artifact).
      let restoredExtras: ExtrasOutput | null = null
      try {
        restoredExtras = await runExtrasRestore({
          groundedTranscript,
          kbConcat: buildKbConcat(loreDocs),
        })
      } catch (err) {
        toast.warning(`Chronicle restored, but extras re-extraction failed: ${(err as Error).message}`)
      }
      setRestorePreview({ chronicle: restored, extras: restoredExtras })
    } catch (err) {
      toast.error(`Restore failed: ${(err as Error).message}`)
    } finally {
      setRestoreRunning(false)
    }
  }

  function applyRestore() {
    if (!restorePreview || !onChronicleRestored) return
    onChronicleRestored(restorePreview.chronicle, restorePreview.extras)
    setRestorePreview(null)
    toast.success('Restored chronicle applied and saved to your library.')
  }

  // Looked for again as each chronicle finishes, so a Vault installed
  // meanwhile is found.
  const { status: vaultStatus } = usePairedVault(chronicle)
  const [vaultSending, setVaultSending] = useState(false)

  async function toVault() {
    if (!campaign.trim()) {
      toast.error(`This chronicle has no campaign name. ${GIVE_A_NAME}, then send it to Vault.`)
      return
    }
    setVaultSending(true)
    await sendToVault({ campaign, sessionNumber, ...shared })
    setVaultSending(false)
  }

  // Tusks-Lore status — polled in the same shape as the Vault check so
  // the "Save to Lore" button only appears when the folder is set up.
  const [loreStatus, setLoreStatus] = useState<LoreStatus | null>(null)
  const [loreSavingMode, setLoreSavingMode] = useState<'full' | 'condensed' | null>(null)
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const next = await getLoreStatus()
        if (!cancelled) setLoreStatus(next)
      } catch {
        if (!cancelled) setLoreStatus(null)
      }
    })()
    return () => { cancelled = true }
  }, [chronicle])

  async function saveToLore(mode: 'full' | 'condensed') {
    if (!campaign.trim()) {
      toast.error(`This chronicle has no campaign name. ${GIVE_A_NAME}, then save it to Tusk's Lore.`)
      return
    }
    setLoreSavingMode(mode)
    try {
      const result = await saveChronicleToLore({
        campaign,
        sessionNumber,
        ...shared,
        mode,
      })
      toast.success(`Saved to Lore: ${result.relativeToLore}`)
    } catch (err) {
      toast.error(`Save to Lore failed: ${(err as Error).message}`)
    } finally {
      setLoreSavingMode(null)
    }
  }

  // Auto-save the chronicle markdown to the repo on disk whenever the
  // composed output changes. Skips empty chronicles and missing campaign
  // names (the server would reject those anyway). De-dupes by content so
  // a parent re-render with identical state doesn't trigger another POST.
  const lastSavedRef = useRef<string | null>(null)
  const warnedNoCampaignRef = useRef(false)
  // One save at a time, each told which file the one before it wrote, so the
  // server can tell this chronicle's own file from another run's.
  const lastDecidedRef = useRef('')
  const ownFileRef = useRef({ path: savedFile, mark: savedFileMark })
  useEffect(() => {
    ownFileRef.current = { path: savedFile, mark: savedFileMark }
  }, [savedFile, savedFileMark])
  const savingRef = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    if (!chronicle.trim() || !settled) return
    if (!campaign.trim()) {
      if (!warnedNoCampaignRef.current) {
        toast.warning(
          `Chronicle generated, but it has no campaign name, so no file was saved. ${GIVE_A_NAME}.`
        )
        warnedNoCampaignRef.current = true
      }
      return
    }
    const markdown = buildMarkdown({ campaign, sessionNumber, ...shared })
    // Fingerprint includes the variant so a reforge copy with the same prose
    // but a different target filename still saves (to its own file).
    const fingerprint = `${autoSaveVariant ?? ''}\u0000${markdown}`
    if (lastSavedRef.current === fingerprint) return
    // Removing entries, or choosing quotes, one by one would say it each time.
    const { removed = [], quotes = [], chosen = false } = shared.extras ?? {}
    const decided = JSON.stringify([removed, chosen, quotes.flatMap((q) => (q.was || q.pieces || (chosen && q.choice) ? [[q.choice, q.line]] : []))])
    const quiet = (opened && lastSavedRef.current === null) || (lastSavedRef.current !== null && lastDecidedRef.current !== decided)
    lastDecidedRef.current = decided
    lastSavedRef.current = fingerprint
    let cancelled = false
    savingRef.current = savingRef.current.then(async () => {
      try {
        const res = await fetch('/api/chronicle/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            campaign,
            sessionNumber,
            content: markdown,
            variant: autoSaveVariant,
            ownPath: ownFileRef.current.path,
            ownMark: ownFileRef.current.mark,
          }),
        })
        const data = (await res.json().catch(() => null)) as
          | { ok?: boolean; path?: string; mark?: string; unchanged?: boolean; keptOther?: boolean; error?: string }
          | null
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error ?? `Save failed (${res.status})`)
        }
        if (data.path) {
          ownFileRef.current = { path: data.path, mark: data.mark }
          onSavedFile?.(data.path, chronicle, data.mark)
        }
        if (cancelled || data.unchanged || (quiet && !data.keptOther)) return
        toast.success(
          `Text copy saved in Tomes’ own folder: ${data.path}` +
            (data.keptOther ? '. A file with that name was already there, from another run or edited since, so it was kept and this one numbered.' : ''),
        )
      } catch (err) {
        if (cancelled) return
        // If the save fails, allow a retry on the next state change by
        // forgetting the cached fingerprint.
        lastSavedRef.current = null
        toast.error(`Auto-save failed: ${(err as Error).message}`)
      }
    })
    return () => {
      cancelled = true
    }
  }, [campaign, sessionNumber, chronicle, shared, settled, autoSaveVariant])

  const refileAs =
    onRefile &&
    pageIdentity?.campaign.trim() &&
    (pageIdentity.campaign !== campaign || pageIdentity.sessionNumber !== sessionNumber)
      ? `${pageIdentity.campaign} — Session ${pageIdentity.sessionNumber}`
      : null

  /** Updating the run state is the whole save: the library auto-save and the
   *  text file both follow it. */
  function saveEdit(text: string) {
    onChronicleRestored?.(text, null)
    setEditing(false)
    toast.success('Chronicle edit saved.')
  }

  return {
    shared,
    condensedVersion,
    quickRecap,
    unknownNames,
    editing,
    setEditing,
    draft,
    saveEdit,
    unrepairedRefusals,
    fallbackModalOpen,
    setFallbackModalOpen,
    repairModalOpen,
    setRepairModalOpen,
    canRestore,
    restoreRunning,
    runRestore,
    restorePreview,
    applyRestore,
    discardRestore: () => setRestorePreview(null),
    vaultStatus,
    vaultSending,
    toVault,
    loreStatus,
    loreSavingMode,
    saveToLore,
    refileAs,
  }
}
